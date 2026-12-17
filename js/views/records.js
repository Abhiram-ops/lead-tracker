// A reusable "list + side panel" screen, used by Contracts and LinkedIn.
// Each screen passes a config (columns, fields, rules); this file does the lists, filters, autosave,
// comments, timeline, delete-with-undo, CSV buttons and live updates the same way Leads does.
import {
  store, on, canEdit, canCreate, canComment, isOwner, nameOf, commentsFor, addComment, addRow, patchRow, deleteRowWithUndo,
} from '../state.js';
import { esc, $, $$, toast, isTyping, confirmTyped } from '../utils/ui.js';
import { fmtDateTime, timeAgo, todayIST } from '../utils/dates.js';
import { describeActivity, withMentions } from '../utils/format.js';
import { exportCsv, openImport } from './importer.js';

export function createRecordView(cfg) {
  const T = cfg.table;
  let el, f, openId, offs = [], raf = 0, keyHandler;
  const rowById = (id) => store[T].find((r) => r.id === id);
  const hash = (id = '') => `#/${cfg.route}${id ? '/' + id : ''}`;

  // ---- lifecycle ------------------------------------------------------------------------------
  function mount(host, arg) {
    el = host;
    f = { filter: cfg.defaultFilter, q: '' };
    el.innerHTML = `
      <div class="page-head">
        <h1>${esc(cfg.title)}</h1>
        <div class="row">
          ${isOwner() ? `<button class="btn" data-act="import">Import CSV</button>` : ''}
          <button class="btn" data-act="export">Export CSV</button>
          ${canCreate() ? `<button class="btn btn-primary" data-act="new">New ${esc(cfg.noun)} <kbd>n</kbd></button>` : ''}
        </div>
      </div>
      <p class="muted small" id="rec-summary"></p>
      <div class="row" style="align-items:end;margin-bottom:10px">
        <label class="field" style="flex:1;min-width:200px"><span>Search</span>
          <input id="rec-search" type="search" placeholder="${esc(cfg.searchHint)}  (press /)" autocomplete="off"></label>
      </div>
      <div id="rec-chips" class="row" style="margin-bottom:10px"></div>
      <div id="rec-table"></div>
      <div id="rec-drawer"></div>`;
    renderChips(); renderTable(); setDrawer(arg);
    offs = [T, 'comments', 'activity_log', 'reviews', 'leads', 'ui'].map((t) => on(t, onData));
    el.addEventListener('click', onClick);
    el.addEventListener('input', onInput);
    el.addEventListener('change', onChange);
    el.addEventListener('submit', onSubmit);
    keyHandler = (e) => { if (e.key === 'Escape' && openId && !document.querySelector('dialog[open]')) closeDrawer(); };
    document.addEventListener('keydown', keyHandler);
  }

  const params = (arg) => setDrawer(arg);

  function unmount() {
    offs.forEach((o) => o()); offs = [];
    document.removeEventListener('keydown', keyHandler);
    cancelAnimationFrame(raf);
    el = null; openId = null;
  }

  const focusSearch = () => $('#rec-search')?.focus();
  const newRecord = () => { if (canCreate()) location.hash = hash('new'); else toast(`Only the owner can add ${cfg.noun}s.`); };

  function onData(d) {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (!el) return;
      renderTable(); syncDrawer();
      if (!d?.local) renderChips();
    });
  }

  // ---- list ------------------------------------------------------------------------------------
  const visible = () => cfg.filter(store[T], f, todayIST());

  function renderChips() {
    $('#rec-chips').innerHTML = cfg.filters.map((c) =>
      `<button class="chip" data-chip="${esc(c.id)}" aria-pressed="${f.filter === c.id}">${esc(c.label)}${cfg.chipCount ? ` <span class="muted">${cfg.chipCount(store[T], c, todayIST())}</span>` : ''}</button>`).join('');
  }

  function renderTable() {
    const rows = visible();
    $('#rec-summary').textContent = cfg.summary ? cfg.summary(rows, store[T]) : `${rows.length} ${cfg.noun}${rows.length === 1 ? '' : 's'}`;
    const host = $('#rec-table');
    if (!rows.length) {
      host.innerHTML = `<p class="empty">${store[T].length ? `No ${esc(cfg.noun)}s match this filter.` : `No ${esc(cfg.noun)}s yet.${canCreate() ? ' Add one, or import a CSV.' : ''}`}</p>`;
      return;
    }
    let lastGroup = null;
    const body = rows.map((r) => {
      const g = cfg.groupBy ? cfg.groupBy(r) : null;
      const head = g !== null && g !== lastGroup ? `<tr class="group"><th colspan="${cfg.columns.length}" scope="colgroup">${esc(g)}</th></tr>` : '';
      lastGroup = g;
      return `${head}<tr class="row-link ${r.id === openId ? 'sel' : ''}" data-id="${esc(r.id)}" tabindex="0" aria-label="Open ${esc(cfg.titleOf(r))}">
        ${cfg.columns.map((c) => `<td>${c.cell(r)}</td>`).join('')}</tr>`;
    }).join('');
    host.innerHTML = `<div class="table-wrap"><table><thead><tr>${cfg.columns.map((c) => `<th scope="col">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  // ---- drawer ----------------------------------------------------------------------------------
  function setDrawer(arg) {
    openId = arg || null;
    if (openId === 'new' && !canCreate()) { toast(`Only the owner can add ${cfg.noun}s.`); return closeDrawer(); }
    if (openId && openId !== 'new' && !rowById(openId)) { toast(`That ${cfg.noun} was not found.`); return closeDrawer(); }
    renderDrawer();
    renderTable();
  }

  function closeDrawer() {
    if (location.hash !== hash()) location.hash = hash();
    else { openId = null; renderDrawer(); renderTable(); }
  }

  function fieldHtml([k, label, o = {}], row, isNew) {
    const dis = (isNew ? !canCreate() : !canEdit(T, k)) || o.disabled;
    const raw = row[k];
    const val = o.get ? o.get(row) : raw ?? '';
    const id = `f-${k}`;
    let control;
    if (o.options) {
      const opts = typeof o.options === 'function' ? o.options(row) : o.options;
      control = `<select id="${id}" data-field="${k}" ${dis ? 'disabled' : ''}>${opts.map(([v, t]) =>
        `<option value="${esc(v)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    } else if (o.area) {
      control = `<textarea id="${id}" data-field="${k}" rows="${o.rows || 3}" ${dis ? 'disabled' : ''}>${esc(val)}</textarea>`;
    } else {
      control = `<input id="${id}" data-field="${k}" type="${o.type || 'text'}" ${o.step ? `step="${o.step}"` : ''} ${o.type === 'number' ? 'min="0"' : ''}
        value="${esc(val)}" ${dis ? 'disabled' : ''} autocomplete="off">`;
    }
    return `<label class="field ${o.full ? 'full' : ''}" for="${id}"><span>${esc(label)}</span>${control}
      ${o.hint ? `<span class="muted small" style="font-weight:400">${esc(o.hint)}</span>` : ''}<span class="err" id="err-${k}" role="alert"></span></label>`;
  }

  function renderDrawer() {
    const host = $('#rec-drawer');
    if (!openId) { host.innerHTML = ''; return; }
    const isNew = openId === 'new';
    const row = isNew ? cfg.newRow() : rowById(openId);
    host.innerHTML = `
      <div class="scrim" data-act="close"></div>
      <aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <div class="drawer-head">
          <h2 id="drawer-title" tabindex="-1">${isNew ? `New ${esc(cfg.noun)}` : esc(cfg.titleOf(row))}</h2>
          <div class="row"><span id="save-state" class="muted small" role="status"></span>
            <button class="icon-btn" data-act="close" aria-label="Close panel">✕</button></div>
        </div>
        <div class="drawer-body">
          <div id="rec-extra"></div>
          <form id="rec-form" class="form-grid" novalidate>
            ${cfg.fields(row, isNew).map((fd) => fieldHtml(fd, row, isNew)).join('')}
            ${isNew ? `<div class="full row end"><button class="btn btn-primary">Create ${esc(cfg.noun)}</button></div>` : ''}
          </form>
          ${!isNew ? `<section><h3>Comments</h3><div id="thread" class="thread" style="margin:8px 0"></div>
            ${canComment() ? `<form id="comment-form" class="stack"><label class="field"><span>Add a comment</span>
                <textarea id="comment-body" rows="2" placeholder="Use @founder or @owner to notify them"></textarea></label>
              <div class="row end"><button class="btn btn-primary btn-sm">Post comment</button></div></form>` : ''}</section>
            <section><h3>Timeline</h3><ul id="timeline" class="timeline" style="margin-top:8px"></ul></section>
            ${isOwner() ? `<section><button class="btn btn-danger btn-sm" data-act="delete">Delete this ${esc(cfg.noun)}…</button></section>` : ''}` : ''}
        </div>
      </aside>`;
    $('#drawer-title').focus();
    syncDrawer(true);
  }

  /** Refresh an open drawer from the store without disturbing what is being typed. */
  function syncDrawer(force) {
    if (!openId || openId === 'new') return;
    const row = rowById(openId);
    if (!row) { closeDrawer(); toast(`This ${cfg.noun} was deleted.`); return; }
    $('#drawer-title').textContent = cfg.titleOf(row);
    for (const input of $$('[data-field]', $('#rec-drawer'))) {
      if (input === document.activeElement && input.tagName !== 'SELECT' && !force) continue;
      const k = input.dataset.field;
      if ($(`#err-${k}`)?.textContent) continue;
      const fd = cfg.fields(row, false).find((x) => x[0] === k);
      const v = fd?.[2]?.get ? fd[2].get(row) : row[k];
      const next = v == null ? '' : String(v);
      if (input.tagName === 'SELECT' && fd && typeof fd[2]?.options === 'function') {
        const html = fd[2].options(row).map(([val, t]) => `<option value="${esc(val)}">${esc(t)}</option>`).join('');
        if (input.dataset.optsHash !== html) { input.innerHTML = html; input.dataset.optsHash = html; }
      }
      if (input.value !== next) input.value = next;
    }
    const extra = $('#rec-extra');
    if (extra && !extra.contains(document.activeElement)) extra.innerHTML = cfg.extra ? cfg.extra(row) : '';
    const thread = $('#thread');
    if (thread) {
      const cs = commentsFor(cfg.entity, row.id);
      thread.innerHTML = cs.length ? cs.map((c) => `<div class="msg"><div class="meta">${esc(nameOf(c.author_email))} · ${esc(timeAgo(c.created_at))}</div>${withMentions(c.body)}</div>`).join('')
        : '<p class="muted small">No comments yet.</p>';
    }
    const tl = $('#timeline');
    if (tl) {
      const items = store.activity_log.filter((a) => a.entity_type === T && a.entity_id === row.id && a.action !== 'delete')
        .map((a) => ({ at: a.at, text: describeActivity(a), who: a.actor })).filter((x) => x.text)
        .sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 40);
      tl.innerHTML = items.length ? items.map((x) => `<li><span class="when">${esc(fmtDateTime(x.at))} · ${esc(nameOf(x.who))}</span><br>${esc(x.text)}</li>`).join('')
        : '<li class="muted">No activity yet.</li>';
    }
  }

  // ---- saving ------------------------------------------------------------------------------------
  async function autosave(input) {
    const k = input.dataset.field;
    const row = rowById(openId);
    if (!row) return;
    const err = $(`#err-${k}`);
    const { value, error } = cfg.normalize(k, input.value, row);
    err.textContent = error || '';
    if (error) return;
    if (JSON.stringify(value ?? null) === JSON.stringify(row[k] ?? null)) return;
    const patch = cfg.patchFor ? cfg.patchFor(k, value, row) : { [k]: value };
    const msgs = cfg.warn ? cfg.warn(k, value, row) : [];
    const state = $('#save-state');
    if (state) state.textContent = 'Saving…';
    try {
      await patchRow(T, row.id, patch);
      if (state) state.textContent = 'Saved';
      msgs.forEach((m) => toast(m, { kind: 'warn', ms: 7000 }));
    } catch { if (state) state.textContent = ''; syncDrawer(true); }
  }

  async function submitNew(form) {
    const payload = {};
    let bad = false;
    for (const input of $$('[data-field]', form)) {
      const k = input.dataset.field;
      const { value, error } = cfg.normalize(k, input.value, {});
      $(`#err-${k}`, form).textContent = error || '';
      if (error) bad = true; else if (value !== null && value !== undefined) payload[k] = value;
    }
    const problems = cfg.validate ? cfg.validate(payload) : {};
    for (const [k, msg] of Object.entries(problems)) { const e = $(`#err-${k}`, form); if (e) { e.textContent = msg; bad = true; } }
    if (bad) return;
    try {
      const saved = await addRow(T, payload);
      toast(`${cfg.noun[0].toUpperCase()}${cfg.noun.slice(1)} created.`);
      location.hash = hash(saved.id);
    } catch { /* toast already shown */ }
  }

  // ---- events ------------------------------------------------------------------------------------
  function onInput(e) {
    if (e.target.id === 'rec-search') { f.q = e.target.value; renderTable(); }
  }

  function onChange(e) {
    if (e.target.matches('#rec-form [data-field]') && openId && openId !== 'new') autosave(e.target);
  }

  function onSubmit(e) {
    e.preventDefault();
    if (e.target.id === 'rec-form' && openId === 'new') submitNew(e.target);
    if (e.target.id === 'comment-form') {
      const ta = $('#comment-body');
      const body = ta.value.trim();
      if (!body) return;
      addComment(cfg.entity, openId, body).then(() => { ta.value = ''; }).catch(() => {});
    }
  }

  async function onClick(e) {
    const t = e.target;
    const chip = t.closest('[data-chip]');
    if (chip) { f.filter = chip.dataset.chip; renderChips(); renderTable(); return; }
    const act = t.closest('[data-act]')?.dataset.act;
    if (act === 'close') return closeDrawer();
    if (act === 'new') return newRecord();
    if (act === 'import') return openImport(cfg.importKey);
    if (act === 'export') return exportCsv(cfg.importKey, visible());
    if (act === 'delete') {
      const row = rowById(openId);
      if (!row) return;
      const ok = await confirmTyped({ title: `Delete this ${cfg.noun}?`, message: `This removes “${esc(cfg.titleOf(row))}”. You get 8 seconds to undo.`, word: 'DELETE' });
      if (ok) { const label = cfg.titleOf(row); closeDrawer(); deleteRowWithUndo(T, row.id, label); }
      return;
    }
    if (act && cfg.actions?.[act]) {
      const row = rowById(openId);
      if (row) { try { await cfg.actions[act](row, t.closest('[data-act]')); } catch { /* shown by state */ } }
      return;
    }
    const tr = t.closest('tr[data-id]');
    if (tr && !t.closest('a')) location.hash = hash(tr.dataset.id);
  }

  // keyboard: Enter on a focused row opens it
  const onKey = (e) => { if (e.key === 'Enter' && e.target.matches?.('tr[data-id]')) location.hash = hash(e.target.dataset.id); };
  const mountWithKeys = (host, arg) => { mount(host, arg); host.addEventListener('keydown', onKey); };

  return { mount: mountWithKeys, params, unmount, focusSearch, newRecord, openId: () => (openId && openId !== 'new' ? openId : null) };
}
