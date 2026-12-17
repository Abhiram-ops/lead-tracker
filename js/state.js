// The app's in-memory copy of the data, plus every action that changes it.
// Views read `store` and call the functions below; they never talk to the backend directly.
// Edits are optimistic (shown instantly, rolled back with a message if the database refuses).
import { createBackend } from './supabase.js';
import { toast } from './utils/ui.js';
import { todayIST, dayOf } from './utils/dates.js';
import { buildInbox } from './utils/inbox.js';
import { outcomePatch, snoozePatch } from './utils/queue.js';
import { DEFAULT_TARGETS } from './utils/constants.js';
import { fieldLabel } from './utils/format.js';
import { insertInChunks } from './utils/batch.js';

export const store = {
  backend: null,
  me: null,               // { email, role: 'owner'|'founder'|null, name, last_seen_at, mentions_read_at }
  leads: [], call_log: [], comments: [], activity_log: [], daily_counts: [], allowed_users: [],
  contracts: [], linkedin_posts: [], reviews: [], daily_snapshots: [], notes: [],
  settings: {},           // key -> value
  readOnly: false,        // founder "browse safely" switch
  peers: [],              // other people currently online: [{ email, name, view }]
  ready: false,
  seenAtLogin: null,      // last_seen_at when this session began (for the catch-up panel)
};

// ---- tiny event bus -----------------------------------------------------------
const bus = new EventTarget();
export const on = (table, fn) => {
  const h = (e) => fn(e.detail);
  bus.addEventListener(table, h);
  return () => bus.removeEventListener(table, h);
};
const emit = (table, detail = {}) => bus.dispatchEvent(new CustomEvent(table, { detail }));

// ---- who can do what (mirrors the database rules; the database is the real guard) ----
const FOUNDER_EDIT = {
  leads: ['founder_decision'], contracts: ['approved_to_send'], linkedin_posts: ['status'], settings: '*',
};
export const isOwner = () => store.me?.role === 'owner';
export const isFounder = () => store.me?.role === 'founder';
export function canEdit(table, field) {
  if (!store.me?.role) return false;
  if (isFounder() && store.readOnly) return false;
  if (isOwner()) return true;
  const f = FOUNDER_EDIT[table];
  return f === '*' || (!!f && (!field || f.includes(field)));
}
/** Adding new leads, contracts or posts is the owner's job (the founder only decides, comments and approves). */
export const canCreate = () => isOwner();
export const canComment = () => !!store.me?.role && !(isFounder() && store.readOnly);

export const nameOf = (email) => store.allowed_users.find((u) => u.email === email)?.name || email || 'Someone';
export const leadById = (id) => store.leads.find((l) => l.id === id);

export function friendly(err) {
  const c = err?.code;
  if (c === '42501') return "You don't have permission to do that.";
  if (c === '23505') return /contract/i.test(err.message || '') ? 'A contract with that ID already exists.' : /linkedin/i.test(err.message || '') ? 'A post for that date, time and account already exists.' : 'That already exists (a lead with the same email?).';
  if (c === '23514') return /contract_id/i.test(err.message || '') ? 'The contract ID must look like LG260105AB12CD3001.' : /phone/i.test(err.message || '') ? "That phone isn't allowed (digits only, country code first)." : "That value isn't allowed.";
  return err?.message || 'Something went wrong.';
}

// ---- boot / load ---------------------------------------------------------------------
export async function boot() {
  store.backend = await createBackend();
  store.me = await store.backend.getUser();
  // Registered AFTER the first lookup so a normal page load never triggers a reload.
  // Only reload when the sign-in state really flips (e.g. you signed in from the emailed link in another tab).
  store.backend.onAuthChange((event) => {
    if (event === 'SIGNED_IN' && !store.me) location.reload();
    if (event === 'SIGNED_OUT' && store.me) location.reload();
  });
  store.readOnly = localStorage.getItem('tracker.readOnly') === '1';
  if (store.me?.role) await loadAll();
  store.ready = true;
}

export async function loadAll() {
  const b = store.backend;
  const [leads, calls, comments, activity, counts, users, settings, contracts, posts, reviews, snaps, notes] = await Promise.all([
    b.list('leads'),
    b.list('call_log', { order: ['at', false] }),
    b.list('comments', { order: ['created_at', true] }),
    b.list('activity_log', { order: ['at', false], limit: 500 }),
    b.list('daily_counts'),
    b.list('allowed_users'),
    b.list('settings'),
    b.list('contracts'),
    b.list('linkedin_posts'),
    b.list('reviews', { order: ['at', true] }),
    b.list('daily_snapshots', { order: ['day', false], limit: 60 }),
    b.list('notes', { order: ['sort', true] }),
  ]);
  Object.assign(store, {
    leads, call_log: calls, comments, activity_log: activity, daily_counts: counts, allowed_users: users,
    contracts, linkedin_posts: posts, reviews, daily_snapshots: snaps, notes,
  });
  store.settings = Object.fromEntries(settings.map((s) => [s.key, s.value]));
  store.seenAtLogin = store.me.last_seen_at || null;
  store.unsubscribe?.();
  store.unsubscribe = b.subscribe(
    ['leads', 'call_log', 'comments', 'activity_log', 'daily_counts', 'settings', 'contracts', 'linkedin_posts', 'reviews', 'notes'], onRemote);
}

export async function signOut() { await store.backend.signOut(); location.reload(); }

export function setReadOnly(on_) {
  store.readOnly = !!on_;
  localStorage.setItem('tracker.readOnly', on_ ? '1' : '0');
  emit('ui');
}

// ---- remote changes (the other person's edits, or our own echo) ---------------------------
const recentEdits = new Map(); // "table:id:field" -> { value, at }
const rowKey = (table, r) => (table === 'daily_counts' ? `${r.day}|${r.metric}` : table === 'settings' ? r.key : table === 'notes' ? r.slug : r.id);

function onRemote({ table, type, row, old }) {
  if (table === 'settings') {
    if (type === 'DELETE') delete store.settings[old.key]; else store.settings[row.key] = row.value;
    return emit('settings');
  }
  const list = store[table];
  if (!Array.isArray(list)) return;
  const src = row || old;
  const key = rowKey(table, src);
  const i = list.findIndex((r) => rowKey(table, r) === key);
  if (type === 'INSERT') {
    if (i < 0) table === 'activity_log' ? list.unshift(row) : list.push(row);
  } else if (type === 'UPDATE') {
    if (i >= 0) { detectConflict(table, list[i], row); list[i] = { ...list[i], ...row }; } else list.push(row);
  } else if (type === 'DELETE' && i >= 0) {
    list.splice(i, 1);
  }
  emit(table, { type, row: src });
}

/** Both people edited the same field: the later write wins; tell whoever got overwritten. */
function detectConflict(table, before, after) {
  if (!after.updated_by || after.updated_by === store.me?.email) return;
  for (const [k, edit] of [...recentEdits]) {
    const [t, id, field] = k.split(':');
    if (t !== table || id !== String(before.id) || Date.now() - edit.at > 120000) continue;
    if (field in after && JSON.stringify(after[field]) !== JSON.stringify(edit.value)) {
      const label = before.company || 'this item';
      toast(`${nameOf(after.updated_by)} also changed ${fieldLabel(field)} on ${label}. Their value is now saved; yours stays in the activity log.`,
        { kind: 'warn', ms: 9000 });
    }
    recentEdits.delete(k);
  }
}

// ---- generic row actions ------------------------------------------------------------------
/** Change fields on a row. Shows at once; rolls back with a message if refused. */
export async function patchRow(table, id, patch) {
  const list = store[table];
  const i = list.findIndex((r) => r.id === id);
  if (i < 0) return null;
  const before = list[i];
  list[i] = { ...before, ...patch };
  for (const [f, v] of Object.entries(patch)) recentEdits.set(`${table}:${id}:${f}`, { value: v, at: Date.now() });
  emit(table, { type: 'UPDATE', row: list[i], local: true });
  try {
    const saved = await store.backend.update(table, id, patch);
    if (saved) {
      const j = list.findIndex((r) => r.id === id);
      if (j >= 0) list[j] = { ...list[j], ...saved };
      emit(table, { type: 'UPDATE', row: list[j], local: true });
    }
    return saved;
  } catch (err) {
    const j = list.findIndex((r) => r.id === id);
    if (j >= 0) list[j] = before;
    for (const f of Object.keys(patch)) recentEdits.delete(`${table}:${id}:${f}`);
    emit(table, { type: 'UPDATE', row: before, local: true });
    toast(friendly(err), { kind: 'error' });
    throw err;
  }
}

/** Add many rows in chunks (see utils/batch.js). items = [{ row, label, values }]. Returns { saved, failed }. */
export async function addRows(table, items, onProgress = () => {}) {
  const { saved, failed } = await insertInChunks(items, {
    insertMany: (rows) => store.backend.insertMany(table, rows),
    insertOne: (row) => store.backend.insert(table, row),
    onProgress,
  });
  const list = store[table];
  const have = new Set(list.map((r) => r.id));
  for (const r of saved) if (!have.has(r.id)) list.push(r);
  if (saved.length) emit(table, { type: 'INSERT', local: true });
  return { saved, failed };
}

export async function addRow(table, row) {
  try {
    const saved = await store.backend.insert(table, row);
    const list = store[table];
    if (!list.some((r) => r.id === saved.id)) list.push(saved);
    emit(table, { type: 'INSERT', row: saved, local: true });
    return saved;
  } catch (err) {
    toast(friendly(err), { kind: 'error' });
    throw err;
  }
}

// ---- leads --------------------------------------------------------------------------------
const UNDO_MS = 8000;

/** Delete leads and ALL their history, with an 8-second undo window before it becomes permanent. */
export function deleteLeadsWithUndo(ids) {
  const removed = store.leads.filter((l) => ids.includes(l.id));
  if (!removed.length) return;
  store.leads = store.leads.filter((l) => !ids.includes(l.id));
  emit('leads', { type: 'DELETE' });
  let undone = false;
  const label = removed.length === 1 ? `"${removed[0].company || 'Lead'}"` : `${removed.length} leads`;
  toast(`Deleting ${label} and all history…`, {
    action: { label: 'Undo', fn: () => { undone = true; store.leads.push(...removed); emit('leads', { type: 'INSERT' }); toast('Restored.'); } },
    ms: UNDO_MS,
  });
  setTimeout(async () => {
    if (undone) return;
    try {
      for (const l of removed) await store.backend.rpc('delete_lead_cascade', { p_id: l.id });
      const gone = new Set(ids);
      store.call_log = store.call_log.filter((c) => !gone.has(c.lead_id));
      store.comments = store.comments.filter((c) => !(c.entity_type === 'lead' && gone.has(c.entity_id)));
      store.activity_log = store.activity_log.filter((a) => !gone.has(a.lead_id));
      emit('call_log'); emit('comments'); emit('activity_log');
    } catch (err) {
      store.leads.push(...removed); emit('leads', { type: 'INSERT' });
      toast(`Could not delete: ${friendly(err)}`, { kind: 'error' });
    }
  }, UNDO_MS);
}

// ---- notes (keyed by slug, not id) -------------------------------------------------------------
export async function saveNote(slug, patch) {
  const i = store.notes.findIndex((n) => n.slug === slug);
  if (i < 0) return;
  const before = store.notes[i];
  store.notes[i] = { ...before, ...patch };
  emit('notes', { local: true });
  try {
    const saved = await store.backend.update('notes', slug, patch);
    if (saved) { const j = store.notes.findIndex((n) => n.slug === slug); if (j >= 0) store.notes[j] = { ...store.notes[j], ...saved }; emit('notes', { local: true }); }
  } catch (err) {
    const j = store.notes.findIndex((n) => n.slug === slug);
    if (j >= 0) store.notes[j] = before;
    emit('notes', { local: true });
    toast(friendly(err), { kind: 'error' });
    throw err;
  }
}

export async function addNote(title) {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'note';
  let slug = base;
  for (let n = 2; store.notes.some((x) => x.slug === slug); n++) slug = `${base}-${n}`;
  const sort = Math.max(0, ...store.notes.map((n) => n.sort || 0)) + 1;
  try {
    const saved = await store.backend.insert('notes', { slug, title: title.trim(), body: '', sort });
    if (!store.notes.some((n) => n.slug === slug)) store.notes.push(saved);
    emit('notes', { local: true });
    return saved;
  } catch (err) { toast(friendly(err), { kind: 'error' }); throw err; }
}

/** Delete rows straight away (no undo window). Used only by "Remove demo data", after a typed confirmation. */
export async function removeRowsNow(table, ids) {
  for (const id of ids) {
    await store.backend.remove(table, id);
    store[table] = store[table].filter((r) => r.id !== id);
  }
  emit(table, { type: 'DELETE' });
}

/** Database size and row counts for the Usage card. Resolves to null if migration 003 has not been run. */
export async function getUsage() {
  try { return await store.backend.rpc('db_usage'); } catch { return null; }
}

/** Delete one contract or LinkedIn post (owner only) with the same 8-second undo as leads. */
export function deleteRowWithUndo(table, id, label) {
  const list = store[table];
  const i = list.findIndex((r) => r.id === id);
  if (i < 0) return;
  const [row] = list.splice(i, 1);
  emit(table, { type: 'DELETE', row });
  let undone = false;
  toast(`Deleting "${label}"…`, {
    action: { label: 'Undo', fn: () => { undone = true; store[table].push(row); emit(table, { type: 'INSERT', row }); toast('Restored.'); } },
    ms: UNDO_MS,
  });
  setTimeout(async () => {
    if (undone) return;
    try { await store.backend.remove(table, id); }
    catch (err) { store[table].push(row); emit(table, { type: 'INSERT', row }); toast(`Could not delete: ${friendly(err)}`, { kind: 'error' }); }
  }, UNDO_MS);
}

// ---- calls ---------------------------------------------------------------------------------
/** Log a call outcome for a lead and move its next-action date. */
export async function logCall(lead, outcome, snoozeDays) {
  const today = todayIST();
  const patch = outcome === 'snooze' ? snoozePatch(snoozeDays, today) : outcomePatch(outcome, lead, today);
  await addRow('call_log', { lead_id: lead.id, outcome, by_email: store.me.email, at: new Date().toISOString() });
  await patchRow('leads', lead.id, patch);
  return patch;
}

// ---- comments / mentions / catch-up ----------------------------------------------------------
export const commentsFor = (type, id) =>
  store.comments.filter((c) => c.entity_type === type && c.entity_id === id)
    .sort((a, b) => (a.created_at < b.created_at ? -1 : 1));

export const addComment = (entity_type, entity_id, body) =>
  addRow('comments', { entity_type, entity_id, body: body.trim(), author_email: store.me.email });

export function unreadMentions() {
  const me = store.me;
  const since = me.mentions_read_at || '';
  return store.comments
    .filter((c) => (c.mentions || []).includes(me.role) && c.author_email !== me.email && c.created_at > since)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

export async function markMentionsRead() {
  store.me.mentions_read_at = new Date().toISOString();
  emit('comments');
  await store.backend.rpc('touch_me', { p_mentions: true });
}

/** Changes by the other person since this user last clicked "Mark as seen". */
export function changesSince() {
  const me = store.me;
  const since = store.seenAtLogin || new Date(Date.now() - 7 * 86400000).toISOString();
  return store.activity_log.filter((a) => a.actor !== me.email && a.at > since);
}

export async function markSeen() {
  store.seenAtLogin = new Date().toISOString();
  store.me.last_seen_at = store.seenAtLogin;
  emit('activity_log');
  await store.backend.rpc('touch_me', { p_mentions: false });
}

// ---- daily counters and targets -----------------------------------------------------------------
export const targets = () => ({ ...DEFAULT_TARGETS, ...(store.settings.targets || {}) });

export function countFor(metric, day = todayIST()) {
  return store.daily_counts.find((c) => c.day === day && c.metric === metric)?.value || 0;
}

export async function bumpCount(metric, delta) {
  const day = todayIST();
  const value = Math.max(0, countFor(metric, day) + delta);
  const i = store.daily_counts.findIndex((c) => c.day === day && c.metric === metric);
  const before = i >= 0 ? store.daily_counts[i] : null;
  if (i >= 0) store.daily_counts[i] = { ...before, value }; else store.daily_counts.push({ day, metric, value });
  emit('daily_counts', { local: true });
  try {
    await store.backend.upsert('daily_counts', [{ day, metric, value }], 'day,metric');
  } catch (err) {
    if (before) store.daily_counts[i] = before; else store.daily_counts = store.daily_counts.filter((c) => !(c.day === day && c.metric === metric));
    emit('daily_counts', { local: true });
    toast(friendly(err), { kind: 'error' });
  }
}

/** Save one setting (shown at once, rolled back with a message if refused). */
export async function setSetting(key, value) {
  const prev = store.settings[key];
  store.settings[key] = value;
  emit('settings');
  try { await store.backend.upsert('settings', [{ key, value }], 'key'); }
  catch (err) { store.settings[key] = prev; emit('settings'); toast(friendly(err), { kind: 'error' }); }
}

export const setTarget = (metric, value) =>
  setSetting('targets', { ...targets(), [metric]: Math.max(0, Math.round(Number(value) || 0)) });

export const revenueTarget = () => Number(store.settings.revenue_target) || 40000;

// ---- founder decisions inbox -----------------------------------------------------------------
export const inbox = () => buildInbox({
  leads: store.leads, contracts: store.contracts, posts: store.linkedin_posts,
  reviews: store.reviews, activity: store.activity_log, today: todayIST(),
});

/** One-click answer on an inbox item. `choice`: Approve/Hold/Reject (lead), approve (contract), Ready/Hold (post). */
export async function decide(item, choice) {
  if (item.kind === 'lead') return patchRow('leads', item.id, { founder_decision: choice });
  if (item.kind === 'contract') return patchRow('contracts', item.id, { approved_to_send: true });
  if (item.kind === 'post') return patchRow('linkedin_posts', item.id, { status: choice === 'Ready' ? 'Ready' : 'Hold for verification' });
}

export const addReview = (entity_type, entity_id) =>
  addRow('reviews', { entity_type, entity_id: String(entity_id), reviewer: store.me.email });

export const reviewOf = (entity_type, entity_id) =>
  store.reviews.filter((r) => r.entity_type === entity_type && r.entity_id === String(entity_id))
    .sort((a, b) => (a.at < b.at ? 1 : -1))[0] || null;

/** Today's numbers, live (the daily snapshot only exists after 23:30 IST). Same keys as a snapshot. */
export function liveMetrics() {
  const day = todayIST();
  return {
    dials: store.call_log.filter((c) => c.outcome !== 'snooze' && dayOf(c.at) === day).length,
    emails: countFor('emails'), invites: countFor('invites'), posts: countFor('posts'), chased: countFor('chased'),
    contracts_sent: store.contracts.filter((c) => c.sent_date === day).length,
    contracts_signed: store.contracts.filter((c) => c.signed_date === day).length,
  };
}

// ---- presence ("Founder is viewing Leads") -----------------------------------------------------
let presence;
export function startPresence(view) {
  const state = { email: store.me.email, name: store.me.name || store.me.email, role: store.me.role, view };
  presence = store.backend.presence('presence', state, (others) => { store.peers = others; emit('ui'); });
}
export const setPresenceView = (view) => presence?.update({
  email: store.me.email, name: store.me.name || store.me.email, role: store.me.role, view,
});

