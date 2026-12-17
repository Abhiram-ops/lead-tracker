// Today: daily checklist with progress ring, "Call next" queue, @mentions, "what changed".
import {
  store, on, canEdit, targets, countFor, bumpCount, setTarget, unreadMentions, markMentionsRead,
  changesSince, markSeen, nameOf, leadById,
} from '../state.js';
import { esc, $, $$, isTyping } from '../utils/ui.js';
import { buildQueue, isOverdue, countDials, dailyProgress } from '../utils/queue.js';
import { todayIST, daysBetween, fmtDate, timeAgo } from '../utils/dates.js';
import { classLabel } from '../utils/constants.js';
import { describeActivity, withMentions, phoneHref, prettyPhone } from '../utils/format.js';
import { outcomeButtons, runOutcome } from './call.js';

let el, offs = [], pending = false, raf = 0;

export function mount(host) {
  el = host;
  render();
  offs = ['leads', 'call_log', 'comments', 'activity_log', 'daily_counts', 'settings', 'ui'].map((t) => on(t, schedule));
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  el.addEventListener('focusout', () => { if (pending) setTimeout(() => { if (!isTyping()) schedule(); }, 0); });
}

export function unmount() {
  offs.forEach((f) => f());
  offs = [];
  cancelAnimationFrame(raf);
  el = null;
}

function schedule() {
  if (!el) return;
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => {
    if (!el) return;
    if (isTyping() && el.contains(document.activeElement)) { pending = true; return; } // don't steal focus mid-typing
    pending = false;
    render();
  });
}

function progressRing(pct) {
  const r = 48, c = 2 * Math.PI * r;
  return `<div class="ring" role="img" aria-label="${Math.round(pct * 100)} percent of today's targets done">
    <svg width="112" height="112" viewBox="0 0 112 112" aria-hidden="true">
      <circle cx="56" cy="56" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="10"/>
      <circle cx="56" cy="56" r="${r}" fill="none" stroke="${pct >= 1 ? 'var(--ok)' : 'var(--accent)'}" stroke-width="10"
        stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}"/>
    </svg><div class="pct">${Math.round(pct * 100)}%</div></div>`;
}

function checklist(today) {
  const t = targets();
  const done = {
    dials: countDials(store.call_log, today),
    emails: countFor('emails'), invites: countFor('invites'), posts: countFor('posts'), chased: countFor('chased'),
  };
  const { rows, overall } = dailyProgress(done, t);
  const editCounts = canEdit('daily_counts');
  const editTargets = canEdit('settings');
  return `<section class="card" aria-labelledby="h-check">
    <div class="card-head"><h2 id="h-check">Today's checklist</h2></div>
    <div class="row" style="gap:16px;margin-bottom:6px">${progressRing(overall)}
      <p class="muted small">${editCounts ? 'Dials count themselves when you log calls. Use +/− for the rest.' : 'Live view of the owner’s day (read-only).'}</p></div>
    ${rows.map((r) => `
      <div class="metric">
        <div><strong>${esc(r.label)}</strong></div>
        <div class="stepper">
          ${editCounts && r.key !== 'dials' ? `<button class="btn btn-sm" data-bump="${r.key}" data-d="-1" aria-label="One fewer ${esc(r.label)}">−</button>` : ''}
          <strong class="mono">${r.value} /</strong>
          <input class="target mono" type="number" min="0" value="${r.target}" data-target="${r.key}" aria-label="${esc(r.label)} daily target" ${editTargets ? '' : 'disabled'}>
          ${editCounts && r.key !== 'dials' ? `<button class="btn btn-sm" data-bump="${r.key}" data-d="1" aria-label="One more ${esc(r.label)}">+</button>` : ''}
        </div>
        <div class="bar" aria-hidden="true"><i class="${r.ratio >= 1 ? 'full' : ''}" style="width:${Math.round(r.ratio * 100)}%"></i></div>
      </div>`).join('')}
  </section>`;
}

function queueCard(l, today) {
  const over = isOverdue(l, today);
  const late = daysBetween(l.next_action_date, today);
  const due = over ? `<span class="pill danger">${late} day${late === 1 ? '' : 's'} overdue</span>` : '<span class="pill warn">Due today</span>';
  return `<article class="qcard ${over ? 'overdue-card' : ''}" aria-label="${esc(l.company)}">
    <div class="title">
      <div><a href="#/leads/${esc(l.id)}">${esc(l.company || 'Unnamed')}</a>
        <div class="muted small">${esc([l.contact, l.title].filter(Boolean).join(' · '))}</div></div>
      <div class="row">${due} ${l.class ? `<span class="pill">${esc(classLabel(l.class))}</span>` : ''}
        ${l.priority === 1 ? '<span class="pill accent">High priority</span>' : ''}</div>
    </div>
    <div class="row small">
      ${l.phone ? `<a href="${esc(phoneHref(l.phone))}" class="mono">${esc(prettyPhone(l.phone))}</a>` : '<span class="muted">No phone</span>'}
      ${l.email ? `<span class="muted">${esc(l.email)}</span>` : ''}
      ${l.next_action ? `<span>Next: <strong>${esc(l.next_action)}</strong></span>` : ''}
    </div>
    ${canEdit('call_log') ? outcomeButtons(l.id) : ''}
  </article>`;
}

function render() {
  const today = todayIST();
  const queueAll = buildQueue(store.leads, today, Infinity);
  const queue = queueAll.slice(0, 10);
  const mentions = unreadMentions();
  const changes = changesSince().map((a) => ({ a, text: describeActivity(a) })).filter((x) => x.text);

  el.innerHTML = `
    <div class="page-head"><h1>Today <span class="muted small">${esc(new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }))}</span></h1></div>
    <div class="grid-2">
      ${checklist(today)}
      <div class="stack">
        ${changes.length ? `<section class="card notice" aria-labelledby="h-changes">
          <div class="card-head"><h2 id="h-changes">What changed since you last looked</h2>
            <button class="btn btn-sm" data-act="seen">Mark as seen</button></div>
          <ul class="plain small">${changes.slice(0, 10).map(({ a, text }) => {
            const lead = leadById(a.lead_id);
            return `<li><strong>${esc(nameOf(a.actor))}</strong> ${esc(text)}${lead ? ` on <a href="#/leads/${esc(lead.id)}">${esc(lead.company)}</a>` : ''}
              <span class="muted">· ${esc(timeAgo(a.at))}</span></li>`; }).join('')}</ul>
          ${changes.length > 10 ? `<p class="muted small">…and ${changes.length - 10} more</p>` : ''}
        </section>` : ''}
        ${mentions.length ? `<section class="card notice mention-n" aria-labelledby="h-mentions">
          <div class="card-head"><h2 id="h-mentions">Mentions for you <span class="pill warn">${mentions.length}</span></h2>
            <button class="btn btn-sm" data-act="mentions">Mark all read</button></div>
          <ul class="plain">${mentions.map((c) => {
            const lead = leadById(c.entity_id);
            return `<li class="msg"><div class="meta">${esc(nameOf(c.author_email))} · ${esc(timeAgo(c.created_at))}${
              lead ? ` · <a href="#/leads/${esc(lead.id)}">${esc(lead.company)}</a>` : ''}</div>${withMentions(c.body)}</li>`; }).join('')}</ul>
        </section>` : ''}
        <section class="card" aria-labelledby="h-queue">
          <div class="card-head"><h2 id="h-queue">Call next</h2>
            <span class="muted small">${queueAll.length} due${queueAll.length > 10 ? ' · showing the top 10' : ''}</span></div>
          ${queue.length ? `<div class="stack">${queue.map((l) => queueCard(l, today)).join('')}</div>`
            : `<p class="empty">Nothing due. Set a next-action date on a lead to see it here.</p>`}
        </section>
      </div>
    </div>`;
}

async function onClick(e) {
  const bump = e.target.closest('[data-bump]');
  if (bump) return bumpCount(bump.dataset.bump, Number(bump.dataset.d));
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'seen') return markSeen();
  if (act === 'mentions') return markMentionsRead();
  const o = e.target.closest('button[data-outcome]');
  if (o) {
    const lead = leadById(o.dataset.lead);
    if (lead) await runOutcome(lead, o);
  }
}

function onChange(e) {
  const t = e.target.closest('[data-target]');
  if (t) setTarget(t.dataset.target, t.value);
}
