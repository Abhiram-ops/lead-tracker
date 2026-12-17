// Demo-mode backend. Used when js/config.js has no Supabase URL, so you can try the
// whole app (both roles, in two browser tabs) before setting anything up.
// Everything lives in THIS browser's localStorage and is fake demo data only.
// It mimics the real database's rules: roles, founder column limits, activity log.
import { addDays, todayIST } from './utils/dates.js';

const KEY = 'tracker-demo-v1';
const SESSION = 'tracker-demo-session';
const TABLES = ['allowed_users', 'leads', 'contracts', 'linkedin_posts', 'comments', 'reviews', 'call_log',
  'daily_counts', 'daily_snapshots', 'settings', 'notes', 'activity_log'];
const PK = { settings: 'key', notes: 'slug', allowed_users: 'email' };
const pk = (t) => PK[t] || 'id';

const FOUNDER_UPDATE = {
  leads: ['founder_decision', 'decision_by', 'decision_at'],
  contracts: ['approved_to_send', 'approved_by', 'approved_at'],
  linkedin_posts: ['status'],
  settings: '*',
};
const FOUNDER_INSERT = ['comments', 'reviews', 'settings'];
const READ_ONLY = ['activity_log', 'allowed_users', 'schema_meta'];

const denied = (what = 'permission denied') => Object.assign(new Error(what), { code: '42501' });

export async function createLocalBackend() {
  let db = readDb();
  if (!db) { db = await seedFromDemo(); writeDb(db); }

  const listeners = new Set();
  const bus = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('tracker-demo-bus') : null;
  const emit = (ev) => listeners.forEach((l) => l(ev));
  bus?.addEventListener('message', (m) => { db = readDb() || db; emit(m.data); });

  const sessionEmail = () => sessionStorage.getItem(SESSION);
  const meNow = () => db.allowed_users.find((u) => u.email === sessionEmail()) || null;
  const roleNow = () => meNow()?.role || null;

  // Every mutation: reload (other tabs may have written), change, save, announce.
  function mutate(fn) {
    db = readDb() || db;
    const events = [];
    const out = fn(events);
    writeDb(db);
    events.forEach((ev) => { emit(ev); bus?.postMessage(ev); });
    return out;
  }

  const actor = () => sessionEmail() || 'system';

  function log(events, table, op, oldRow, newRow) {
    const base = newRow || oldRow;
    const entityType = table;
    const leadId = table === 'leads' ? base.id
      : (table === 'comments' || table === 'reviews') ? (base.entity_type === 'lead' ? base.entity_id : null)
      : base.lead_id || null;
    const push = (field, o, n) => {
      const row = { id: nextLogId(), at: new Date().toISOString(), actor: actor(), entity_type: entityType,
        entity_id: base[pk(table)], lead_id: leadId, action: op, field, old_value: o ?? null, new_value: n ?? null };
      db.activity_log.push(row);
      events.push({ table: 'activity_log', type: 'INSERT', row });
    };
    if (op === 'insert') {
      push(table === 'comments' ? 'body' : table === 'call_log' ? 'outcome' : null, null,
        table === 'comments' ? String(base.body).slice(0, 300) : table === 'call_log' ? base.outcome : table === 'leads' ? base.company : null);
    } else if (op === 'update') {
      for (const k of Object.keys(newRow)) {
        if (k === 'updated_at' || k === 'updated_by') continue;
        if (JSON.stringify(newRow[k]) !== JSON.stringify(oldRow[k])) push(k, oldRow[k], newRow[k]);
      }
    } else push(null, null, null);
  }
  const nextLogId = () => (db.activity_log.reduce((m, r) => Math.max(m, r.id), 0) || 0) + 1;

  function checkUnique(table, row, selfId) {
    const dup = (pred) => db[table].some((r) => r[pk(table)] !== selfId && pred(r));
    const err = (name) => Object.assign(new Error(`duplicate key value violates unique constraint "${name}"`), { code: '23505' });
    if (table === 'leads' && row.email && dup((r) => (r.email || '').toLowerCase() === row.email.toLowerCase())) throw err('leads_email_uq');
    if (table === 'contracts' && dup((r) => r.contract_id === row.contract_id)) throw err('contracts_contract_id_key');
    if (table === 'linkedin_posts' && dup((r) => r.post_date === row.post_date && r.post_time === row.post_time && r.account === row.account)) throw err('linkedin_posts_unique');
  }

  function validate(table, row) {
    if (table === 'contracts' && !/^LG[0-9]{6}[A-Z0-9]{7}[0-9]{3}$/.test(row.contract_id || '')) {
      throw Object.assign(new Error('new row violates check constraint "contracts_contract_id_check"'), { code: '23514' });
    }
    if (table === 'leads' && row.phone && !/^\+?[0-9]{7,15}$/.test(row.phone)) {
      throw Object.assign(new Error('new row violates check constraint "leads_phone_check"'), { code: '23514' });
    }
  }

  function allowed(op, table, patch) {
    const role = roleNow();
    if (READ_ONLY.includes(table)) return false;
    if (role === 'owner') return true;
    if (role !== 'founder') return false;
    if (op === 'insert') return FOUNDER_INSERT.includes(table);
    if (op === 'update') {
      const ok = FOUNDER_UPDATE[table];
      if (!ok) return false;
      if (ok === '*') return true;
      const keys = Object.keys(patch).filter((k) => k !== 'updated_at' && k !== 'updated_by');
      if (table === 'linkedin_posts' && patch.status && !['Hold for verification', 'Ready'].includes(patch.status)) return false;
      return keys.every((k) => ok.includes(k));
    }
    return false;
  }

  const stamp = (table, row, isNew) => {
    const now = new Date().toISOString();
    if (['leads', 'contracts', 'linkedin_posts'].includes(table)) {
      if (isNew) { row.created_by = actor(); row.created_at = now; }
      row.updated_by = actor(); row.updated_at = now;
    }
    if (['settings', 'notes'].includes(table)) { row.updated_by = actor(); row.updated_at = now; }
  };

  const api = {
    mode: 'demo',

    // ---- auth ----
    async getUser() { db = readDb() || db; const u = meNow(); return u ? { ...u } : null; },
    onAuthChange() {},
    demoUsers() { return db.allowed_users.map((u) => ({ ...u })); },
    async signIn(email) {
      const u = db.allowed_users.find((x) => x.email === email.trim().toLowerCase());
      if (u) sessionStorage.setItem(SESSION, u.email);
      return { instant: !!u };
    },
    async signOut() { sessionStorage.removeItem(SESSION); },

    // ---- data ----
    async list(table, { order, limit } = {}) {
      db = readDb() || db;
      let rows = structuredClone(db[table] || []);
      if (order) {
        const [col, asc = true] = order;
        rows.sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (asc ? 1 : -1));
      }
      return limit ? rows.slice(0, limit) : rows;
    },

    async insert(table, row) {
      return mutate((events) => {
        if (!allowed('insert', table, row)) throw denied('new row violates row-level security policy');
        const r = { ...row };
        if (pk(table) === 'id' && !r.id) r.id = crypto.randomUUID();
        if (table === 'leads') Object.assign(r, { company: '', ticket_over_5k: 'Unknown', priority: 2, ...r });
        if (table === 'contracts') Object.assign(r, { company: '', status: 'Promised', approved_to_send: false, ...r });
        if (table === 'contracts' && r.status === 'Signed' && !r.signed_date) r.signed_date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        if (table === 'linkedin_posts') Object.assign(r, { status: 'Draft', needs_client_consent: false, post_time: '09:00:00', ...r });
        if (table === 'comments') {
          r.author_email = actor(); r.created_at = new Date().toISOString();
          r.mentions = [...new Set([...(r.body || '').matchAll(/@(owner|founder)\b/gi)].map((m) => m[1].toLowerCase()))];
        }
        if (table === 'reviews') { r.reviewer = actor(); r.at = new Date().toISOString(); }
        if (table === 'call_log') Object.assign(r, { at: new Date().toISOString(), by_email: actor(), source: 'manual', ...r });
        validate(table, r); checkUnique(table, r, null); stamp(table, r, true);
        db[table].push(r);
        events.push({ table, type: 'INSERT', row: r });
        if (!['daily_counts'].includes(table)) log(events, table, 'insert', null, r);
        return structuredClone(r);
      });
    },

    /** Many rows, all or nothing (like the real database): a refused row undoes the whole batch. */
    async insertMany(table, rows) {
      const before = structuredClone(db[table]);
      const out = [];
      try { for (const r of rows) out.push(await api.insert(table, r)); }
      catch (e) { await mutate(() => { db[table] = before; }); throw e; }
      return out;
    },

    async update(table, id, patch) {
      return mutate((events) => {
        if (!allowed('update', table, patch)) throw denied(`Founder role cannot change: ${Object.keys(patch).join(', ')}`);
        const idx = db[table].findIndex((r) => r[pk(table)] === id);
        if (idx < 0) return null;
        const oldRow = db[table][idx];
        const r = { ...oldRow, ...patch };
        if (table === 'leads' && 'founder_decision' in patch && patch.founder_decision !== oldRow.founder_decision) {
          r.decision_by = actor(); r.decision_at = r.founder_decision ? new Date().toISOString() : null;
        }
        if (table === 'contracts' && 'approved_to_send' in patch && patch.approved_to_send !== oldRow.approved_to_send) {
          r.approved_by = r.approved_to_send ? actor() : null; r.approved_at = r.approved_to_send ? new Date().toISOString() : null;
        }
        if (table === 'contracts' && r.status !== oldRow.status) {
          if (r.status === 'Signed' && !r.signed_date) r.signed_date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
          else if (r.status !== 'Signed') r.signed_date = null;
        }
        validate(table, r); checkUnique(table, r, id); stamp(table, r, false);
        db[table][idx] = r;
        events.push({ table, type: 'UPDATE', row: r, old: oldRow });
        if (table !== 'daily_counts') log(events, table, 'update', oldRow, r);
        return structuredClone(r);
      });
    },

    async upsert(table, rows, onConflict = 'id') {
      const keys = onConflict.split(',');
      const out = [];
      for (const row of rows) {
        const cur = db[table].find((r) => keys.every((k) => r[k] === row[k]));
        out.push(cur ? await api.update(table, cur[pk(table)], row) : await api.insert(table, row));
      }
      return out;
    },

    async remove(table, id) {
      return mutate((events) => {
        if (roleNow() !== 'owner' || READ_ONLY.includes(table)) throw denied();
        const idx = db[table].findIndex((r) => r[pk(table)] === id);
        if (idx < 0) return;
        const [oldRow] = db[table].splice(idx, 1);
        events.push({ table, type: 'DELETE', old: oldRow, row: null });
        log(events, table, 'delete', oldRow, null);
      });
    },

    async rpc(name, args = {}) {
      if (name === 'ping') return new Date().toISOString();
      if (name === 'db_usage') {
        const rows = Object.fromEntries(['leads', 'contracts', 'linkedin_posts', 'call_log', 'comments', 'activity_log', 'daily_snapshots'].map((t) => [t, db[t].length]));
        return { db_bytes: 8_500_000 + JSON.stringify(db).length, limit_bytes: 524288000, rows };
      }
      if (name === 'touch_me') {
        return mutate((events) => {
          const u = db.allowed_users.find((x) => x.email === sessionEmail());
          if (!u) return;
          u.last_seen_at = new Date().toISOString();
          if (args.p_mentions) u.mentions_read_at = u.last_seen_at;
        });
      }
      if (name === 'delete_lead_cascade') {
        return mutate((events) => {
          if (roleNow() !== 'owner') throw denied('Only the owner can delete leads');
          const id = args.p_id;
          const gone = (t, pred) => { const del = db[t].filter(pred); db[t] = db[t].filter((r) => !pred(r)); return del; };
          gone('comments', (r) => r.entity_type === 'lead' && r.entity_id === id).forEach((old) => events.push({ table: 'comments', type: 'DELETE', old }));
          gone('reviews', (r) => r.entity_type === 'lead' && r.entity_id === id);
          gone('call_log', (r) => r.lead_id === id).forEach((old) => events.push({ table: 'call_log', type: 'DELETE', old }));
          db.contracts.forEach((c) => { if (c.lead_id === id) c.lead_id = null; });
          gone('leads', (r) => r.id === id).forEach((old) => events.push({ table: 'leads', type: 'DELETE', old }));
          db.activity_log = db.activity_log.filter((r) => r.lead_id !== id);
          const row = { id: nextLogId(), at: new Date().toISOString(), actor: actor(), entity_type: 'lead', entity_id: id,
            lead_id: null, action: 'delete', field: null, old_value: null, new_value: null };
          db.activity_log.push(row);
          events.push({ table: 'activity_log', type: 'INSERT', row });
        });
      }
      throw new Error(`Unknown function ${name}`);
    },

    subscribe(_tables, cb) { listeners.add(cb); return () => listeners.delete(cb); },

    // ---- presence between tabs ----
    presence(_room, state, onSync) {
      const ch = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('tracker-demo-presence') : null;
      const id = crypto.randomUUID();
      const peers = new Map();
      let mine = state;
      const announce = () => ch?.postMessage({ id, state: mine, ts: Date.now() });
      const sync = () => {
        const now = Date.now();
        for (const [k, v] of peers) if (now - v.ts > 15000) peers.delete(k);
        onSync([...peers.values()].map((v) => v.state));
      };
      ch?.addEventListener('message', (m) => {
        if (m.data.gone) peers.delete(m.data.id); else peers.set(m.data.id, m.data);
        if (m.data.ts && !m.data.reply) ch.postMessage({ id, state: mine, ts: Date.now(), reply: true });
        sync();
      });
      announce();
      const timer = setInterval(() => { announce(); sync(); }, 5000);
      addEventListener('pagehide', () => ch?.postMessage({ id, gone: true }));
      return {
        update(s) { mine = s; announce(); },
        leave() { clearInterval(timer); ch?.postMessage({ id, gone: true }); ch?.close(); },
      };
    },

    // ---- demo-only helpers ----
    async resetDemo() { db = await seedFromDemo(); writeDb(db); },
  };
  return api;
}

// ---------------------------------------------------------------------------
function readDb() {
  try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; }
}
function writeDb(db) { localStorage.setItem(KEY, JSON.stringify(db)); }

/** Build the demo database from data/demo.json. Dates are relative to today. */
async function seedFromDemo() {
  const demo = await (await fetch('data/demo.json')).json();
  const today = todayIST();
  const iso = (daysAgo, hour = 10) => new Date(Date.now() - daysAgo * 86400000 + (hour - 10) * 3600000).toISOString();
  const db = Object.fromEntries(TABLES.map((t) => [t, []]));
  db.allowed_users = demo.allowed_users.map((u) => ({ last_seen_at: iso(3), mentions_read_at: iso(3), ...u }));
  db.settings = Object.entries(demo.settings).map(([key, value]) => ({ key, value, updated_by: 'system', updated_at: iso(10) }));
  db.notes = demo.notes.map((n, i) => ({ sort: i + 1, updated_by: 'system', updated_at: iso(10), ...n }));
  const owner = demo.allowed_users.find((u) => u.role === 'owner').email;
  const founder = demo.allowed_users.find((u) => u.role === 'founder').email;
  const byKey = {};
  for (const l of demo.leads) {
    const { key, next_in, touched_ago, ...rest } = l;
    const id = crypto.randomUUID();
    byKey[key] = id;
    db.leads.push({
      id, company: '', contact: null, title: null, email: null, phone: null, country: null, class: null, icp_fit: null,
      ticket_over_5k: 'Unknown', priority: 2, last_touch: touched_ago == null ? null : iso(touched_ago),
      next_action: null, next_action_date: next_in == null ? null : addDays(today, next_in), notes: null,
      founder_decision: null, decision_by: null, decision_at: null,
      created_by: owner, created_at: iso(14), updated_by: owner, updated_at: iso(2), ...rest,
    });
  }
  for (const c of demo.call_log) {
    db.call_log.push({ id: crypto.randomUUID(), lead_id: byKey[c.lead], outcome: c.outcome, note: null, by_email: owner,
      at: iso(c.ago_days, c.hour ?? 11), source: 'manual', external_id: null, duration_s: null, campaign: null });
  }
  const keys = Object.keys(byKey);
  for (let i = 0; i < (demo.dials_today || 0); i++) {
    db.call_log.push({ id: crypto.randomUUID(), lead_id: byKey[keys[i % keys.length]], outcome: ['no_answer', 'voicemail', 'called'][i % 3], note: null,
      by_email: owner, at: new Date(Date.now() - i * 60000).toISOString(), source: 'manual', external_id: null, duration_s: null, campaign: null });
  }
  for (const c of demo.comments) {
    const body = c.body;
    db.comments.push({ id: crypto.randomUUID(), entity_type: 'lead', entity_id: byKey[c.lead],
      author_email: c.by === 'founder' ? founder : owner, body, created_at: iso(c.ago_days ?? 1),
      mentions: [...new Set([...body.matchAll(/@(owner|founder)\b/gi)].map((m) => m[1].toLowerCase()))] });
  }
  for (const d of demo.daily_counts) db.daily_counts.push({ id: crypto.randomUUID(), day: today, metric: d.metric, value: d.value });
  // contracts, LinkedIn posts, and ~4 weeks of daily snapshots (weekdays only)
  const ymd = (daysAgo) => addDays(today, -daysAgo);
  const yymmdd = (day) => day.slice(2).replace(/-/g, '');
  (demo.contracts || []).forEach((c, i) => {
    const created = ymd(c.sent_ago ?? 0);
    db.contracts.push({
      id: crypto.randomUUID(), contract_id: `LG${yymmdd(created)}F9X2K8M${String(i + 1).padStart(3, '0')}`, lead_id: byKey[c.lead] || null,
      company: c.company, status: c.status, sent_date: c.sent_ago != null ? ymd(c.sent_ago) : null, offer_type: c.offer,
      unit_price: c.price, volume: c.volume, notes: null, approved_to_send: !!c.approved, approved_by: c.approved ? founder : null,
      approved_at: c.approved ? iso(c.sent_ago ?? 1) : null, signed_date: c.signed_ago != null ? ymd(c.signed_ago) : null,
      created_by: owner, created_at: iso(c.sent_ago ?? 1), updated_by: owner, updated_at: iso(c.signed_ago ?? c.sent_ago ?? 1),
    });
  });
  for (const p of demo.posts || []) {
    db.linkedin_posts.push({
      id: crypto.randomUUID(), post_date: addDays(today, p.day), post_time: p.time + ':00', account: p.account, topic: p.topic,
      status: p.status, checks_required: p.consent ? 'Confirm quote wording' : null, needs_client_consent: !!p.consent, caption: p.caption,
      asset_url: null, published_url: null, created_by: owner, created_at: iso(5), updated_by: owner, updated_at: iso(2),
    });
  }
  for (let i = 1; i <= 30; i++) {
    const day = ymd(i);
    const dow = new Date(day + 'T00:00:00Z').getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const byClass = {};
    db.leads.forEach((l) => { byClass[l.class || 'none'] = (byClass[l.class || 'none'] || 0) + 1; });
    db.daily_snapshots.push({ day, created_at: iso(i, 18), metrics: {
      dials: 28 + ((i * 7) % 38), emails: 8 + ((i * 3) % 14), invites: 10 + ((i * 5) % 18), posts: i % 3 === 0 ? 1 : 0, chased: i % 4,
      contracts_sent: i % 6 === 0 ? 1 : 0, contracts_signed: i === 6 || i === 2 ? 1 : 0, leads_total: db.leads.length, leads_by_class: byClass,
      pipeline_value: 0, signed_mtd: 0 } });
  }
  // a few activity entries so the "what changed" panel has something to show on first load
  let n = 1;
  for (const a of demo.activity) {
    db.activity_log.push({ id: n++, at: iso(a.ago_days, a.hour ?? 15), actor: a.by === 'founder' ? founder : owner,
      entity_type: 'leads', entity_id: byKey[a.lead], lead_id: byKey[a.lead], action: 'update',
      field: a.field, old_value: a.old ?? null, new_value: a.new ?? null });
  }
  return db;
}
