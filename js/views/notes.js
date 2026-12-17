// Notes & rules (call rules, scripts, booking slots, exit line...), plus the Usage card and demo-data tools.
// Both people can read the notes; only the owner edits them.
import { store, on, canEdit, isOwner, saveNote, addNote, getUsage, nameOf } from '../state.js';
import { esc, $, toast, isTyping, confirmTyped, dialog } from '../utils/ui.js';
import { timeAgo } from '../utils/dates.js';
import { loadDemoData, removeDemoData, countDemoRows } from '../utils/demoload.js';

let el, offs = [], raf = 0, usage, usageLoaded = false, demoStatus = '';
const mb = (b) => (Number(b) / 1048576).toFixed(b > 1e8 ? 0 : 1);

export function mount(host) {
  el = host; usage = null; usageLoaded = false;
  render();
  offs = ['notes', 'ui'].map((t) => on(t, schedule));
  el.addEventListener('change', onChange);
  el.addEventListener('click', onClick);
  el.addEventListener('submit', onSubmit);
  getUsage().then((u) => { usage = u; usageLoaded = true; if (el) renderUsage(); });
}

export function unmount() { offs.forEach((f) => f()); offs = []; cancelAnimationFrame(raf); el = null; }

function schedule(d) {
  if (!el || d?.local) return;      // our own edits are already on screen
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => { if (el && !(isTyping() && el.contains(document.activeElement))) render(); });
}

function render() {
  const editable = canEdit('notes');
  el.innerHTML = `
    <div class="page-head"><h1>Notes &amp; rules</h1>
      ${editable ? '<button class="btn" data-act="new-note">New note</button>' : '<span class="pill">Read-only: only the owner edits notes</span>'}</div>
    <div class="cards">
      ${store.notes.map((n) => `
        <section class="card" aria-labelledby="n-${esc(n.slug)}">
          <div class="card-head"><h2 id="n-${esc(n.slug)}">${esc(n.title)}</h2>
            <span class="small muted" data-meta="${esc(n.slug)}">${n.updated_by && n.updated_by !== 'system' ? `edited by ${esc(nameOf(n.updated_by))} · ${esc(timeAgo(n.updated_at))}` : ''}</span></div>
          <textarea class="note-body" data-slug="${esc(n.slug)}" rows="8" aria-label="${esc(n.title)}" ${editable ? '' : 'readonly'}
            placeholder="${editable ? 'Write here. Saves when you click away.' : 'Nothing written yet.'}">${esc(n.body)}</textarea>
        </section>`).join('')}
      <section class="card" id="usage-card" aria-labelledby="h-usage"></section>
      ${isOwner() && store.backend.mode !== 'demo' ? `<section class="card" id="demo-card" aria-labelledby="h-demo">
        <div class="card-head"><h2 id="h-demo">Demo data</h2></div>
        <p class="small">Want to try the app before using real leads? Load a set of <strong>fake</strong> leads, contracts and posts
          (example.com emails, fictional phone numbers). Remove them again whenever you like. Only exact demo rows are removed, never your own.</p>
        <div class="btns"><button class="btn" data-act="load-demo">Load demo data</button>
          <button class="btn btn-danger" data-act="remove-demo">Remove demo data…</button></div>
        <p class="small muted" id="demo-status" role="status">${esc(demoStatus)}</p></section>` : ''}
      <section class="card" aria-labelledby="h-priv">
        <div class="card-head"><h2 id="h-priv">Your data</h2></div>
        <ul class="small plain">
          <li>Everything lives in your own Supabase project. Nothing is sent to anyone else, and there are no trackers.</li>
          <li>Delete a person on request: open the lead, then <em>Delete lead and all its history</em> (owner only).</li>
          <li>CSV exports contain real contact details: keep them private and delete them when done.</li>
        </ul></section>
    </div>`;
  renderUsage();
}

function renderUsage() {
  const card = $('#usage-card', el);
  if (!card) return;
  let body;
  if (!usageLoaded) body = '<p class="muted small">Checking…</p>';
  else if (!usage) body = '<p class="small">Usage numbers are not available yet. Run <code>supabase/migrations/003_digest_usage.sql</code> in the Supabase SQL editor.</p>';
  else {
    const ratio = Math.min(1, usage.db_bytes / usage.limit_bytes);
    body = `<p class="big mono" style="font-size:1.4rem">${mb(usage.db_bytes)} MB <span class="muted small">of ${mb(usage.limit_bytes)} MB free database</span></p>
      <div class="bar" aria-hidden="true"><i class="${ratio > 0.8 ? 'warn' : ''}" style="width:${Math.max(1, Math.round(ratio * 100))}%"></i></div>
      <p class="small muted">${Math.round(ratio * 100)}% used. ${ratio > 0.8 ? 'Getting full: export what you need and prune old activity.' : 'Plenty of room for years of this kind of data.'}</p>
      <div class="usage-rows">${Object.entries(usage.rows || {}).map(([k, v]) => `<div><span class="muted small">${esc(k.replace(/_/g, ' '))}</span><strong class="mono">${Number(v).toLocaleString('en-US')}</strong></div>`).join('')}</div>`;
  }
  card.innerHTML = `<div class="card-head"><h2 id="h-usage">Usage</h2></div>${body}`;
}

async function onChange(e) {
  const ta = e.target.closest('.note-body');
  if (!ta || ta.readOnly) return;
  const n = store.notes.find((x) => x.slug === ta.dataset.slug);
  if (!n || n.body === ta.value) return;
  try { await saveNote(n.slug, { body: ta.value }); toast('Saved.'); const m = $(`[data-meta="${n.slug}"]`, el); if (m) m.textContent = 'saved just now'; }
  catch { ta.value = n.body; }
}

async function onSubmit(e) { e.preventDefault(); }

async function onClick(e) {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'new-note') {
    const d = dialog({ title: 'New note', body: `<form class="stack" id="nn"><label class="field"><span>Title</span><input id="nn-title" maxlength="60" autocomplete="off" required></label>
      <div class="row end"><button class="btn btn-primary">Create</button></div></form>` });
    $('#nn-title', d.el).focus();
    $('#nn', d.el).addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const title = $('#nn-title', d.el).value.trim();
      if (!title) return;
      try { await addNote(title); d.close(); render(); } catch { /* toast shown */ }
    });
  } else if (act === 'load-demo') {
    const say = (t) => { demoStatus = t; const s = $('#demo-status', el); if (s) s.textContent = t; };
    const btn = e.target.closest('button'); btn.disabled = true;
    try {
      const made = await loadDemoData((i, t) => say(`Adding ${i} of ${t}…`));
      say(`Added ${made.leads} leads, ${made.contracts} contracts and ${made.posts} posts.`);
    } catch (err) { say(`Stopped: ${err.message}`); }
    btn.disabled = false;
  } else if (act === 'remove-demo') {
    const c = await countDemoRows();
    if (!c.leads && !c.contracts && !c.posts) return toast('No demo data found.');
    const ok = await confirmTyped({
      title: 'Remove demo data?', word: 'REMOVE',
      message: `This deletes ${c.leads} demo lead${c.leads === 1 ? '' : 's'} (with their calls and comments), ${c.contracts} demo contract${c.contracts === 1 ? '' : 's'} and ${c.posts} demo post${c.posts === 1 ? '' : 's'}. Your own data is not touched. Contracts and posts go immediately; leads get 8 seconds to undo.`,
      confirmLabel: 'Remove demo data',
    });
    if (ok) { try { await removeDemoData(); } catch (err) { toast(err.message, { kind: 'error' }); } }
  }
}
