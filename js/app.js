// App shell: boots the data layer, shows login or the main screen, routes tabs, handles shortcuts.
import { boot, store, on, signOut, setReadOnly, isFounder, isOwner, canEdit, canCreate, startPresence, setPresenceView, unreadMentions, inbox } from './state.js';
import { esc, $, $$, dialog, isTyping, toast } from './utils/ui.js';
import { buildQueue } from './utils/queue.js';
import { todayIST } from './utils/dates.js';
import * as loginView from './views/login.js';
import * as todayView from './views/today.js';
import * as leadsView from './views/leads.js';
import * as founderView from './views/founder.js';
import * as contractsView from './views/contracts.js';
import * as linkedinView from './views/linkedin.js';
import * as notesView from './views/notes.js';
import { openCallDialog } from './views/call.js';

// Tabs that exist so far. Later modules (Contracts, LinkedIn, Founder, Notes) are added here.
const VIEWS = {
  founder: { label: 'Founder view', mod: founderView },
  today: { label: 'Today', mod: todayView },
  leads: { label: 'Leads', mod: leadsView },
  contracts: { label: 'Contracts', mod: contractsView },
  linkedin: { label: 'LinkedIn', mod: linkedinView },
  notes: { label: 'Notes', mod: notesView },
};
const DEFAULT_VIEW = { owner: 'today', founder: 'founder' };

const root = document.getElementById('app');
let current = null; // { name, mod }

function route() {
  const [, name = '', arg = ''] = location.hash.split('/');
  return { name: VIEWS[name] ? name : DEFAULT_VIEW[store.me.role], arg: decodeURIComponent(arg) };
}

function renderShell() {
  root.innerHTML = `
    <header class="topbar">
      <span class="brand"><i aria-hidden="true"></i>Lead Tracker</span>
      <nav class="tabs" aria-label="Sections" id="tabs"></nav>
      <div class="who" id="who"></div>
    </header>
    <div id="banners"></div>
    <main id="view" tabindex="-1"></main>`;
  renderTop();
}

function renderTop() {
  const { name } = route();
  const unread = unreadMentions().length;
  const waiting = inbox().length;
  $('#tabs').innerHTML = Object.entries(VIEWS).map(([k, v]) => `
    <a class="tab" href="#/${k}" ${k === name ? 'aria-current="page"' : ''}>${v.label}${
      k === 'today' && unread ? `<span class="badge-dot" aria-label="${unread} unread mentions">${unread}</span>` : ''}${
      k === 'founder' && waiting ? `<span class="badge-dot" aria-label="${waiting} waiting on the founder">${waiting}</span>` : ''}</a>`).join('');
  const me = store.me;
  const peers = store.peers.map((p) => `${esc(p.name)} is viewing ${esc(p.view || 'the app')}`).join(' · ');
  $('#who').innerHTML = `
    ${peers ? `<span class="presence" role="status">${peers}</span>` : ''}
    ${isFounder() ? `<label class="row small" style="gap:6px"><input type="checkbox" id="ro" ${store.readOnly ? 'checked' : ''} style="width:auto"> Read-only</label>` : ''}
    <span class="pill accent" title="${esc(me.email)}">${esc(me.name || me.email)} · ${esc(me.role)}</span>
    <button class="icon-btn" id="theme" aria-label="Switch light/dark theme">◐</button>
    ${store.backend.mode === 'demo' ? '' : '<button class="btn btn-sm" id="pw">Password</button>'}
    <button class="btn btn-sm" id="out">Sign out</button>`;
  $('#banners').innerHTML = store.backend.mode === 'demo'
    ? `<div class="banner demo" role="note">Demo mode: fake data, stored only in this browser. Fill in <code>js/config.js</code> to connect your real database.
        <button class="btn btn-sm" id="reset-demo">Reset demo data</button></div>` : '';
}

async function show() {
  const { name, arg } = route();
  if (current?.name !== name) {
    current?.mod.unmount?.();
    current = { name, mod: VIEWS[name].mod };
    // A fresh container every time: screens attach listeners to it, and a clone has none of the old ones.
    const old = $('#view');
    const el = old.cloneNode(false);
    old.replaceWith(el);
    current.mod.mount(el, arg);
    setPresenceView(VIEWS[name].label);
  } else {
    current.mod.params?.(arg); // same tab, new argument (e.g. a different lead)
  }
  renderTop();
}

function showNotAllowed() {
  root.innerHTML = `
    <div class="login"><div class="card">
      <h1>No access</h1>
      <p>You're signed in as <strong>${esc(store.me.email)}</strong>, but that email isn't on this tracker's allow-list.</p>
      <button class="btn" id="out">Sign out</button>
    </div></div>`;
  $('#out').addEventListener('click', signOut);
}

function changePasswordDialog() {
  const d = dialog({ title: 'Change your password', body: `
    <form class="stack" novalidate>
      <label class="field"><span>New password (at least 10 characters)</span><input type="password" id="pw1" autocomplete="new-password"></label>
      <label class="field"><span>Type it again</span><input type="password" id="pw2" autocomplete="new-password"></label>
      <p id="pw-msg" class="small overdue" role="status"></p>
      <div class="row end"><button class="btn btn-primary" id="pw-save">Save password</button></div>
    </form>` });
  const form = d.el.querySelector('form'), msg = $('#pw-msg', d.el);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = $('#pw1', d.el).value, b = $('#pw2', d.el).value;
    if (a.length < 10) { msg.textContent = 'Use at least 10 characters.'; return; }
    if (a !== b) { msg.textContent = 'The two passwords do not match.'; return; }
    $('#pw-save', d.el).disabled = true;
    try { await store.backend.changePassword(a); d.close(); toast('Password changed.'); }
    catch (err) { msg.textContent = err.message; $('#pw-save', d.el).disabled = false; }
  });
}

function bindGlobal() {
  document.addEventListener('click', (e) => {
    const t = e.target.closest('#out, #theme, #reset-demo, #pw');
    if (!t) return;
    if (t.id === 'out') signOut();
    if (t.id === 'theme') {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      localStorage.setItem('tracker.theme', next);
    }
    if (t.id === 'pw') changePasswordDialog();
    if (t.id === 'reset-demo') store.backend.resetDemo().then(() => location.reload());
  });
  document.addEventListener('change', (e) => { if (e.target.id === 'ro') setReadOnly(e.target.checked); });
  addEventListener('hashchange', show);
  on('ui', renderTop);
  on('comments', renderTop);

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isTyping() || document.querySelector('dialog[open]')) return;
    const k = e.key;
    if (k === '/') {
      e.preventDefault();
      if (current?.mod.focusSearch) current.mod.focusSearch();
      else { location.hash = '#/leads'; setTimeout(() => $('#lead-search')?.focus(), 30); }
    } else if (k === 'n' && canCreate()) {
      e.preventDefault();
      if (current?.mod.newRecord) current.mod.newRecord(); else location.hash = '#/leads/new';
    }
    else if (k === 'c' && canEdit('call_log')) { e.preventDefault(); quickCall(); }
    else if (k === '?') { e.preventDefault(); help(); }
  });
}

/** "c": log a call for the lead that is open, otherwise the top of the Call next queue. */
function quickCall() {
  const openId = current?.name === 'leads' ? leadsView.openLeadId?.() : null;
  const lead = store.leads.find((l) => l.id === openId) || buildQueue(store.leads, todayIST(), 1)[0];
  if (!lead) return toast('Nothing due to call right now.');
  openCallDialog(lead);
}

function help() {
  dialog({
    title: 'Keyboard shortcuts',
    body: `<ul class="plain">
      <li><kbd>/</kbd> Search (this screen, or leads)</li>
      <li><kbd>n</kbd> New lead, contract or post (whichever screen you are on)</li>
      <li><kbd>c</kbd> Log a call (open lead, or the next one due)</li>
      <li><kbd>?</kbd> This help</li>
      <li><kbd>Esc</kbd> Close a panel or dialog</li>
    </ul>`,
  });
}

(async function start() {
  try {
    await boot();
  } catch (err) {
    root.innerHTML = `<div class="login"><div class="card"><h1>Can't start</h1><p>${esc(err.message)}</p>
      <p class="muted small">Check the values in js/config.js and that you ran supabase/schema.sql.</p></div></div>`;
    return;
  }
  if (!store.me) return loginView.mount(root);
  if (!store.me.role) return showNotAllowed();
  renderShell();
  bindGlobal();
  startPresence('Today');
  await show();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
