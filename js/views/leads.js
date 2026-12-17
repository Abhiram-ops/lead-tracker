// Leads: searchable/filterable/sortable table, bulk actions, and a side drawer
// (autosaving fields, comments with @mentions, per-lead timeline).
import {
  store, on, canEdit, canCreate, canComment, isOwner, patchRow, addRow, deleteLeadsWithUndo,
  commentsFor, addComment, nameOf, leadById,
} from '../state.js';
import { esc, $, $$, debounce, dialog, confirmTyped, toast, isTyping } from '../utils/ui.js';
import { CLASSES, classLabel, ICP, TICKET, DECISIONS } from '../utils/constants.js';
import { emptyFilter, PRESETS, filterLeads, sortLeads, isDefaultFilter, sameFilter } from '../utils/leadfilter.js';
import { todayIST, fmtDate, timeAgo, fmtDateTime } from '../utils/dates.js';
import { describeActivity, withMentions, prettyPhone } from '../utils/format.js';
import { outcomeButtons, runOutcome } from './call.js';
import { exportCsv, openImport } from './importer.js';

const PAGE = 100;
const SAVED_KEY = 'tracker.savedFilters';

let el, offs = [], f, sort, selected, shown, openId = null, raf = 0, keyHandler;

const loadSaved = () => { try { return JSON.parse(localStorage.getItem(SAVED_KEY)) || []; } catch { return []; } };
const storeSaved = (list) => localStorage.setItem(SAVED_KEY, JSON.stringify(list));

export const openLeadId = () => (openId && openId !== 'new' ? openId : null);

// ---- lifecycle ------------------------------------------------------------------------
export function mount(host, arg) {
  el = host; f = emptyFilter();
  const handed = sessionStorage.getItem('tracker.preset'); // set by the Founder view's "Open these leads"
  if (handed) { sessionStorage.removeItem('tracker.preset'); const p = PRESETS.find((x) => x.id === handed); if (p) f = { ...emptyFilter(), ...p.f }; }
  sort = { key: 'next_action_date', dir: 'asc' }; selected = new Set(); shown = PAGE;
  el.innerHTML = `
    <div class="page-head">
      <h1>Leads</h1>
      <div class="row">
        ${isOwner() ? '<button class="btn" data-act="import">Import CSV</button>' : ''}
        <button class="btn" data-act="export">Export CSV</button>
        ${canCreate() ? '<button class="btn btn-primary" data-act="new">New lead <kbd>n</kbd></button>' : ''}
      </div>
    </div>
    <div id="lf-toolbar"></div>
    <div id="lf-chips" class="row" style="margin:10px 0"></div>
    <div id="lf-bulk"></div>
    <div id="lf-table"></div>
    <div id="lf-drawer"></div>`;
  renderToolbar(); renderChips(); renderTable(); renderBulk();
  setDrawer(arg);
  offs = ['leads', 'call_log', 'comments', 'activity_log', 'ui'].map((t) => on(t, onData));
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);
  el.addEventListener('submit', onSubmit);
  keyHandler = (e) => { if (e.key === 'Escape' && openId && !document.querySelector('dialog[open]')) closeDrawer(); };
  document.addEventListener('keydown', keyHandler);
}

export function params(arg) { setDrawer(arg); }

export function unmount() {
  offs.forEach((o) => o()); offs = [];
  document.removeEventListener('keydown', keyHandler);
  cancelAnimationFrame(raf);
  el = null; openId = null;
}

function onData(d) {
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => {
    if (!el) return;
    renderTable(); renderBulk(); syncDrawer();
    if (!d?.local) renderChips();
  });
}

// ---- toolbar, chips, bulk ------------------------------------------------------------------
function renderToolbar() {
  const sel = (key, label, opts) => `<label class="field"><span>${label}</span>
    <select data-filter="${key}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${f[key] === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  $('#lf-toolbar').innerHTML = `
    <div class="row" style="align-items:end">
      <label class="field" style="flex:1;min-width:200px"><span>Search</span>
        <input id="lead-search" type="search" placeholder="Company, name, email, phone…  (press /)" value="${esc(f.q)}" autocomplete="off"></label>
      <div class="field"><span>Class</span>
        <details class="dd"><summary class="btn">${f.classes.length ? `${f.classes.length} selected` : 'Any class'} ▾</summary>
          <div class="panel">
            <label><input type="checkbox" data-class="" ${f.classes.includes('') ? 'checked' : ''}> No class yet</label>
            ${CLASSES.map((c) => `<label><input type="checkbox" data-class="${c.code}" ${f.classes.includes(c.code) ? 'checked' : ''}> ${esc(c.code)} ${esc(c.label)}</label>`).join('')}
          </div></details></div>
      ${sel('icp', 'ICP fit', [['', 'Any'], ...ICP.map((v) => [v, v]), ['none', 'Not set']])}
      ${sel('ticket', 'Ticket > $5k', [['', 'Any'], ...TICKET.map((v) => [v, v])])}
      ${sel('decision', 'Founder decision', [['', 'Any'], ['needs', 'Needs a decision'], ['none', 'None yet'], ...DECISIONS.map((v) => [v, v])])}
      ${sel('due', 'Next action', [['', 'Any'], ['overdue', 'Overdue'], ['today', 'Today'], ['week', 'Next 7 days'], ['none', 'No date']])}
    </div>`;
}

function renderChips() {
  const saved = loadSaved();
  const chip = (attrs, label, on_) => `<button class="chip" ${attrs} aria-pressed="${on_}">${esc(label)}</button>`;
  $('#lf-chips').innerHTML = `
    ${PRESETS.map((p) => chip(`data-preset="${p.id}"`, p.label, sameFilter(f, p.f))).join('')}
    ${saved.map((s, i) => `<span class="chip" aria-pressed="${sameFilter(f, s.f)}" style="padding:0">
        <button class="chip" style="border:0;background:none;color:inherit" data-saved="${i}" aria-pressed="${sameFilter(f, s.f)}">${esc(s.name)}</button>
        <button class="icon-btn" data-del-saved="${i}" aria-label="Remove saved filter ${esc(s.name)}" style="padding:0 8px 0 0">✕</button></span>`).join('')}
    ${isDefaultFilter(f) ? '' : `<button class="chip" data-act="save-filter">＋ Save this filter</button>
       <button class="btn btn-sm btn-ghost" data-act="clear">Clear filters</button>`}`;
}

function renderBulk() {
  const n = selected.size;
  const box = $('#lf-bulk');
  if (!n) { box.innerHTML = ''; return; }
  const canClass = canEdit('leads', 'class'), canDec = canEdit('leads', 'founder_decision');
  box.innerHTML = `<div class="card row between" role="region" aria-label="Bulk actions" style="margin-bottom:10px">
    <strong>${n} selected</strong>
    <div class="row">
      ${canClass ? `<select id="bulk-class" aria-label="Set class for selected"><option value="">Set class…</option>
          ${CLASSES.map((c) => `<option value="${c.code}">${esc(c.code)} ${esc(c.label)}</option>`).join('')}</select>
        <button class="btn btn-sm" data-act="bulk-class">Apply</button>
        <input type="date" id="bulk-date" aria-label="Set next action date for selected" style="width:auto">
        <button class="btn btn-sm" data-act="bulk-date">Set date</button>` : ''}
      ${canDec ? `<select id="bulk-decision" aria-label="Set founder decision for selected"><option value="">Founder decision…</option>
          ${DECISIONS.map((d) => `<option>${d}</option>`).join('')}</select>
        <button class="btn btn-sm" data-act="bulk-decision">Apply</button>` : ''}
      ${isOwner() ? '<button class="btn btn-sm btn-danger" data-act="bulk-delete">Delete…</button>' : ''}
      <button class="btn btn-sm btn-ghost" data-act="clear-sel">Clear</button>
    </div></div>`;
}

// ---- table --------------------------------------------------------------------------------
const COLS = [
  ['company', 'Company'], ['class', 'Class'], ['icp_fit', 'ICP'], ['ticket_over_5k', '> $5k'],
  ['next_action_date', 'Next action'], ['last_touch', 'Last touch'], ['founder_decision', 'Founder'],
];

function renderTable() {
  const today = todayIST();
  const rows = sortLeads(filterLeads(store.leads, f, today), sort);
  const total = store.leads.length;
  const slice = rows.slice(0, shown);
  const allOn = slice.length > 0 && slice.every((l) => selected.has(l.id));
  const aria = (k) => (sort.key === k ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
  const arrow = (k) => (sort.key === k ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '');
  const decPill = (d) => (d ? `<span class="pill ${d === 'Approve' ? 'ok' : d === 'Reject' ? 'danger' : 'warn'}">${d}</span>` : '<span class="muted">—</span>');

  $('#lf-table').innerHTML = `
    <p class="muted small" role="status">${rows.length === total ? `${total} leads` : `${rows.length} of ${total} leads`}</p>
    ${rows.length ? `<div class="table-wrap"><table>
      <thead><tr><th class="cb"><input type="checkbox" data-sel-all aria-label="Select all shown" ${allOn ? 'checked' : ''}></th>
        ${COLS.map(([k, t]) => `<th aria-sort="${aria(k)}"><button data-sort="${k}">${t}${arrow(k)}</button></th>`).join('')}</tr></thead>
      <tbody>${slice.map((l) => {
        const over = l.next_action_date && l.next_action_date < today && !['9a', '9b', '9c'].includes(l.class);
        return `<tr class="row-link ${selected.has(l.id) ? 'sel' : ''}" data-id="${esc(l.id)}">
          <td class="cb"><input type="checkbox" data-sel aria-label="Select ${esc(l.company)}" ${selected.has(l.id) ? 'checked' : ''}></td>
          <td><a href="#/leads/${esc(l.id)}"><strong>${esc(l.company || 'Unnamed')}</strong></a>
            <div class="muted small">${esc([l.contact, l.title].filter(Boolean).join(' · '))}</div></td>
          <td>${l.class ? `<span class="pill">${esc(classLabel(l.class))}</span>` : '<span class="muted">—</span>'}</td>
          <td>${esc(l.icp_fit || '—')}</td><td>${esc(l.ticket_over_5k)}</td>
          <td><span class="${over ? 'overdue' : ''}">${esc(fmtDate(l.next_action_date))}</span>
            <div class="muted small">${esc(l.next_action || '')}</div></td>
          <td class="muted">${l.last_touch ? esc(timeAgo(l.last_touch)) : '—'}</td>
          <td>${decPill(l.founder_decision)}</td></tr>`;
      }).join('')}</tbody></table></div>
      ${rows.length > shown ? `<p style="text-align:center"><button class="btn" data-act="more">Show ${Math.min(PAGE, rows.length - shown)} more</button></p>` : ''}`
      : `<p class="empty">${total ? 'No leads match these filters.' : 'No leads yet.' + (canCreate() ? ' Press <kbd>n</kbd> to add the first one.' : '')}</p>`}`;
}

// ---- drawer ---------------------------------------------------------------------------------
function setDrawer(arg) {
  openId = arg || null;
  if (openId === 'new' && !canCreate()) { toast('Only the owner can add leads.'); return closeDrawer(); }
  if (openId && openId !== 'new' && !leadById(openId)) { toast('That lead was not found.'); return closeDrawer(); }
  renderDrawer();
}

function closeDrawer() {
  if (location.hash !== '#/leads') location.hash = '#/leads';
  else { openId = null; renderDrawer(); }
}

const SELECT_FIELDS = {
  class: [['', '— none —'], ...CLASSES.map((c) => [c.code, `${c.code} ${c.label}`])],
  icp_fit: [['', '— not set —'], ...ICP.map((v) => [v, v])],
  ticket_over_5k: TICKET.map((v) => [v, v]),
  priority: [['1', '1 · High'], ['2', '2 · Normal'], ['3', '3 · Low']],
  founder_decision: [['', '— no decision —'], ...DECISIONS.map((v) => [v, v])],
};
const FIELDS = [
  ['company', 'Company', { full: true }], ['contact', 'Contact'], ['title', 'Title'],
  ['email', 'Email', { type: 'email' }], ['phone', 'Phone (country code, no spaces)', { hint: 'e.g. 447700900123' }],
  ['country', 'Country'], ['class', 'Class'], ['icp_fit', 'ICP fit'], ['ticket_over_5k', 'Ticket over $5k'],
  ['priority', 'Priority'], ['next_action', 'Next action'], ['next_action_date', 'Next action date', { type: 'date' }],
  ['notes', 'Notes', { full: true, area: true }], ['founder_decision', 'Founder decision', { full: true }],
];

function fieldHtml([k, label, o = {}], lead, isNew) {
  const dis = isNew ? !canCreate() : !canEdit('leads', k);
  const val = lead[k] ?? (k === 'priority' ? 2 : '');
  const id = `f-${k}`;
  let control;
  if (SELECT_FIELDS[k]) {
    control = `<select id="${id}" data-field="${k}" ${dis ? 'disabled' : ''}>${SELECT_FIELDS[k].map(([v, t]) =>
      `<option value="${esc(v)}" ${String(val) === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  } else if (o.area) {
    control = `<textarea id="${id}" data-field="${k}" ${dis ? 'disabled' : ''}>${esc(val)}</textarea>`;
  } else {
    control = `<input id="${id}" data-field="${k}" type="${o.type || 'text'}" value="${esc(val)}" ${dis ? 'disabled' : ''} autocomplete="off">`;
  }
  return `<label class="field ${o.full ? 'full' : ''}" for="${id}"><span>${esc(label)}</span>${control}
    ${o.hint ? `<span class="muted small" style="font-weight:400">${esc(o.hint)}</span>` : ''}<span class="err" id="err-${k}" role="alert"></span></label>`;
}

function renderDrawer() {
  const host = $('#lf-drawer');
  if (!openId) { host.innerHTML = ''; return; }
  const isNew = openId === 'new';
  const lead = isNew ? { priority: 2, ticket_over_5k: 'Unknown' } : leadById(openId);
  host.innerHTML = `
    <div class="scrim" data-act="close"></div>
    <aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
      <div class="drawer-head">
        <h2 id="drawer-title" tabindex="-1">${isNew ? 'New lead' : esc(lead.company || 'Unnamed')}</h2>
        <div class="row"><span id="save-state" class="muted small" role="status"></span>
          <button class="icon-btn" data-act="close" aria-label="Close panel">✕</button></div>
      </div>
      <div class="drawer-body">
        <form id="lead-form" class="form-grid" novalidate>
          ${FIELDS.map((fd) => fieldHtml(fd, lead, isNew)).join('')}
          <p class="full muted small" id="decision-meta"></p>
          ${isNew ? '<div class="full row end"><button class="btn btn-primary">Create lead</button></div>' : ''}
        </form>
        ${!isNew && canEdit('call_log') ? `<section><h3>Log a call</h3><div style="margin-top:8px">${outcomeButtons(lead.id)}</div></section>` : ''}
        ${!isNew ? `<section><h3>Comments</h3><div id="thread" class="thread" style="margin:8px 0"></div>
          ${canComment() ? `<form id="comment-form" class="stack"><label class="field"><span>Add a comment</span>
              <textarea id="comment-body" rows="2" placeholder="Use @founder or @owner to notify them"></textarea></label>
            <div class="row end"><button class="btn btn-primary btn-sm">Post comment</button></div></form>` : ''}</section>
          <section><h3>Timeline</h3><ul id="timeline" class="timeline" style="margin-top:8px"></ul></section>
          ${isOwner() ? `<section><button class="btn btn-danger btn-sm" data-act="delete-lead">Delete lead and all its history…</button>
            <p class="muted small">Permanently removes this person, their calls, comments and activity. Use for deletion requests.</p></section>` : ''}` : ''}
      </div>
    </aside>`;
  $('#drawer-title').focus();
  syncDrawer(true);
}

/** Refresh an already-open drawer from the store without disturbing what the user is typing. */
function syncDrawer(force) {
  if (!openId) return;
  if (openId === 'new') return;
  const lead = leadById(openId);
  if (!lead) { closeDrawer(); toast('This lead was deleted.'); return; }
  $('#drawer-title').textContent = lead.company || 'Unnamed';
  for (const input of $$('[data-field]', $('#lf-drawer'))) {
    if (input === document.activeElement && input.tagName !== 'SELECT' && !force) continue; // never overwrite text being typed
    if ($(`#err-${input.dataset.field}`)?.textContent) continue; // keep what the user typed while it is flagged invalid
    const v = lead[input.dataset.field];
    const next = v == null ? (input.dataset.field === 'priority' ? '2' : '') : String(v);
    if (input.value !== next) input.value = next;
  }
  const meta = $('#decision-meta');
  if (meta) meta.textContent = lead.decision_by && lead.founder_decision
    ? `${lead.founder_decision} set by ${nameOf(lead.decision_by)} · ${timeAgo(lead.decision_at)}` : '';

  const thread = $('#thread');
  if (thread) {
    const cs = commentsFor('lead', lead.id);
    thread.innerHTML = cs.length ? cs.map((c) => `<div class="msg"><div class="meta">${esc(nameOf(c.author_email))} · ${esc(timeAgo(c.created_at))}</div>${withMentions(c.body)}</div>`).join('')
      : '<p class="muted small">No comments yet.</p>';
  }
  const tl = $('#timeline');
  if (tl) {
    const items = [
      ...store.activity_log.filter((a) => a.lead_id === lead.id && a.entity_type === 'leads' && a.action !== 'delete')
        .map((a) => ({ at: a.at, text: describeActivity(a), who: a.actor })),
      ...store.call_log.filter((c) => c.lead_id === lead.id)
        .map((c) => ({ at: c.at, text: `call: ${c.outcome.replace('_', ' ')}${c.duration_s ? ` (${c.duration_s}s)` : ''}`, who: c.by_email })),
    ].filter((x) => x.text).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 40);
    tl.innerHTML = items.length ? items.map((x) => `<li><span class="when">${esc(fmtDateTime(x.at))} · ${esc(nameOf(x.who))}</span><br>${esc(x.text)}</li>`).join('')
      : '<li class="muted">No activity yet.</li>';
  }
}

// ---- field validation ---------------------------------------------------------------------------
function normalize(k, raw) {
  let v = typeof raw === 'string' ? raw.trim() : raw;
  if (k === 'company') return v ? { value: v } : { error: 'Company is required' };
  if (k === 'email') {
    v = v.toLowerCase();
    return v && !/^\S+@\S+\.\S+$/.test(v) ? { error: 'Enter a valid email address' } : { value: v || null };
  }
  if (k === 'phone') {
    v = v.replace(/[\s().-]/g, '');
    if (v.startsWith('00')) v = '+' + v.slice(2);
    return v && !/^\+?[0-9]{7,15}$/.test(v) ? { error: 'Digits only, country code first (e.g. 447700900123)' } : { value: v || null };
  }
  if (k === 'priority') return { value: Number(v) || 2 };
  return { value: v === '' ? null : v };
}

async function autosave(input) {
  const k = input.dataset.field;
  const lead = leadById(openId);
  if (!lead) return;
  const err = $(`#err-${k}`);
  const { value, error } = normalize(k, input.value);
  err.textContent = error || '';
  if (error) return;
  if ((lead[k] ?? null) === value) { if (input.type !== 'date') input.value = value ?? ''; return; }
  input.value = value ?? '';
  const state = $('#save-state');
  state.textContent = 'Saving…';
  try {
    await patchRow('leads', lead.id, { [k]: value });
    state.textContent = 'Saved ✓';
    setTimeout(() => { if (state.isConnected && state.textContent === 'Saved ✓') state.textContent = ''; }, 2000);
  } catch {
    input.value = lead[k] ?? '';
    state.textContent = 'Not saved';
  }
}

async function createLead(form) {
  const payload = {};
  let bad = false;
  for (const input of $$('[data-field]', form)) {
    const k = input.dataset.field;
    const { value, error } = normalize(k, input.value);
    $(`#err-${k}`, form).textContent = error || '';
    if (error) bad = true; else if (value !== null) payload[k] = value;
  }
  if (bad) return;
  try {
    const saved = await addRow('leads', payload);
    toast('Lead created.');
    location.hash = `#/leads/${saved.id}`;
  } catch { /* toast already shown */ }
}

// ---- events -------------------------------------------------------------------------------------
function refilter() {
  shown = PAGE; selected.clear();
  renderChips(); renderTable(); renderBulk();
}

const onInput = debounce((e) => {
  if (e.target.id === 'lead-search') { f.q = e.target.value; refilter(); }
}, 150);

function onChange(e) {
  const t = e.target;
  if (t.dataset.filter) { f[t.dataset.filter] = t.value; return refilter(); }
  if (t.dataset.class !== undefined) {
    const code = t.dataset.class;
    f.classes = t.checked ? [...f.classes, code] : f.classes.filter((c) => c !== code);
    return refilter();
  }
  if (t.dataset.field && openId && openId !== 'new') return autosave(t);
  if (t.hasAttribute('data-sel')) {
    const id = t.closest('tr').dataset.id;
    t.checked ? selected.add(id) : selected.delete(id);
    t.closest('tr').classList.toggle('sel', t.checked);
    return renderBulk();
  }
  if (t.hasAttribute('data-sel-all')) {
    const rows = sortLeads(filterLeads(store.leads, f, todayIST()), sort).slice(0, shown);
    rows.forEach((l) => (t.checked ? selected.add(l.id) : selected.delete(l.id)));
    renderTable(); renderBulk();
  }
}

function onSubmit(e) {
  e.preventDefault();
  if (e.target.id === 'lead-form' && openId === 'new') createLead(e.target);
  if (e.target.id === 'comment-form') {
    const ta = $('#comment-body');
    const body = ta.value.trim();
    if (!body) return;
    addComment('lead', openId, body).then(() => { ta.value = ''; syncDrawer(); }).catch(() => {});
  }
}

async function bulkApply(patch, label) {
  const ids = [...selected];
  let ok = 0;
  for (const id of ids) { try { await patchRow('leads', id, patch); ok++; } catch { break; } }
  if (ok) toast(`${label}: ${ok} lead${ok === 1 ? '' : 's'} updated.`);
  selected.clear(); renderTable(); renderBulk();
}

async function onClick(e) {
  const t = e.target;
  const sortBtn = t.closest('[data-sort]');
  if (sortBtn) {
    const k = sortBtn.dataset.sort;
    sort = { key: k, dir: sort.key === k && sort.dir === 'asc' ? 'desc' : 'asc' };
    return renderTable();
  }
  const preset = t.closest('[data-preset]');
  if (preset) {
    const p = PRESETS.find((x) => x.id === preset.dataset.preset);
    f = sameFilter(f, p.f) ? emptyFilter() : { ...emptyFilter(), ...p.f };
    renderToolbar(); return refilter();
  }
  const sv = t.closest('[data-saved]');
  if (sv) { f = { ...emptyFilter(), ...loadSaved()[sv.dataset.saved].f }; renderToolbar(); return refilter(); }
  const del = t.closest('[data-del-saved]');
  if (del) { const l = loadSaved(); l.splice(Number(del.dataset.delSaved), 1); storeSaved(l); return renderChips(); }

  const o = t.closest('button[data-outcome]');
  if (o) { const lead = leadById(o.dataset.lead); if (lead) await runOutcome(lead, o); return; }

  const act = t.closest('[data-act]')?.dataset.act;
  if (act) return action(act);

  if (t.closest('[data-sel], [data-sel-all], a, button, input, select, textarea, label')) return;
  const tr = t.closest('tr[data-id]');
  if (tr) location.hash = `#/leads/${tr.dataset.id}`;
}

async function action(act) {
  if (act === 'new') location.hash = '#/leads/new';
  else if (act === 'import') openImport('leads');
  else if (act === 'export') exportCsv('leads', sortLeads(filterLeads(store.leads, f, todayIST()), sort));
  else if (act === 'close') closeDrawer();
  else if (act === 'more') { shown += PAGE; renderTable(); }
  else if (act === 'clear') { f = emptyFilter(); renderToolbar(); refilter(); }
  else if (act === 'clear-sel') { selected.clear(); renderTable(); renderBulk(); }
  else if (act === 'save-filter') saveFilterDialog();
  else if (act === 'bulk-class') { const v = $('#bulk-class').value; if (v) bulkApply({ class: v }, `Class ${v}`); }
  else if (act === 'bulk-date') { const v = $('#bulk-date').value; if (v) bulkApply({ next_action_date: v }, 'Next action date'); }
  else if (act === 'bulk-decision') { const v = $('#bulk-decision').value; if (v) bulkApply({ founder_decision: v }, `Decision ${v}`); }
  else if (act === 'bulk-delete') {
    const ids = [...selected];
    const ok = await confirmTyped({
      title: `Delete ${ids.length} lead${ids.length === 1 ? '' : 's'}?`,
      message: `This permanently removes ${ids.length === 1 ? 'this person' : 'these people'} and <strong>all their history</strong> (calls, comments, activity). You get 8 seconds to undo.`,
    });
    if (ok) { deleteLeadsWithUndo(ids); selected.clear(); renderBulk(); }
  } else if (act === 'delete-lead') {
    const lead = leadById(openId);
    const ok = await confirmTyped({
      title: 'Delete lead and all history?',
      message: `This permanently removes <strong>${esc(lead.company || 'this lead')}</strong>, their calls, comments and activity. You get 8 seconds to undo.`,
    });
    if (ok) { deleteLeadsWithUndo([lead.id]); closeDrawer(); }
  }
}

function saveFilterDialog() {
  const d = dialog({
    title: 'Save this filter',
    body: `<form id="sf" class="stack"><label class="field"><span>Name</span><input id="sf-name" maxlength="40" required></label>
      <p class="muted small">Saved filters live in this browser only.</p>
      <div class="row end"><button class="btn btn-primary">Save</button></div></form>`,
  });
  $('#sf-name', d.el).focus();
  $('#sf', d.el).addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#sf-name', d.el).value.trim();
    if (!name) return;
    storeSaved([...loadSaved(), { name, f: { ...f } }]);
    d.close(); renderChips();
  });
}
