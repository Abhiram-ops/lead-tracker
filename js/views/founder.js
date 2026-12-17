// Founder view: one screen with the numbers that matter and everything waiting on the founder.
// The founder lands here. The owner sees the same page ("what the founder sees") with the inbox read-only.
import {
  store, on, isFounder, canEdit, canComment, inbox, decide, addReview, reviewOf, addComment, revenueTarget, setSetting,
  targets, liveMetrics, nameOf, commentsFor, unreadMentions, markMentionsRead, leadById,
} from '../state.js';
import { esc, $, $$, toast, isTyping } from '../utils/ui.js';
import { todayIST, addDays, fmtDate, timeAgo, daysBetween, weekStart } from '../utils/dates.js';
import { classLabel } from '../utils/constants.js';
import { inboxCounts } from '../utils/inbox.js';
import {
  signedThisMonth, pipelineValue, pipelineByClass, funnel, weekActivity, waitingContracts, postsDueToday, snapshotSeries, dayScore,
} from '../utils/founder.js';
import { weeklySummary } from '../utils/summary.js';
import { withMentions } from '../utils/format.js';

const SHOW_ITEMS = 8;
const money = (n) => '$' + Math.round(n).toLocaleString('en-US');

let el, offs = [], raf = 0, pending = false, trendDays = 7, showAll = false;

export function mount(host) {
  el = host;
  render();
  offs = ['leads', 'contracts', 'linkedin_posts', 'reviews', 'comments', 'call_log', 'daily_counts', 'settings', 'activity_log', 'ui']
    .map((t) => on(t, schedule));
  el.addEventListener('click', onClick);
  el.addEventListener('submit', onSubmit);
  el.addEventListener('change', onChange);
  el.addEventListener('focusout', () => { if (pending) setTimeout(() => { if (!isTyping()) schedule(); }, 0); });
}

export function unmount() { offs.forEach((f) => f()); offs = []; cancelAnimationFrame(raf); el = null; }

function schedule() {
  if (!el) return;
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => {
    if (!el) return;
    if ((isTyping() && el.contains(document.activeElement)) || el.querySelector('details[open]')) { pending = true; return; }
    pending = false; render();
  });
}

// ---- pieces ---------------------------------------------------------------------------------
function sparkline(series, label) {
  const vals = series.map((s) => s.value);
  const nums = vals.filter((v) => v != null);
  if (!nums.length) return '<span class="muted small">no data yet</span>';
  const w = 150, h = 38, max = Math.max(...nums, 1);
  const x = (i) => (series.length === 1 ? w / 2 : (i / (series.length - 1)) * (w - 4) + 2);
  const y = (v) => h - 4 - (v / max) * (h - 8);
  let d = '', pen = false;
  vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)} `; pen = true; });
  const last = vals[vals.length - 1];
  const avg = Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}: today ${last ?? 'none'}, average ${avg}">
    <path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    ${last != null ? `<circle cx="${x(vals.length - 1)}" cy="${y(last)}" r="3" fill="var(--accent)"/>` : ''}</svg>
    <span class="small muted">avg ${avg}</span>`;
}

function bar(ratio, full) { return `<div class="bar" aria-hidden="true"><i class="${full ? 'full' : ''}" style="width:${Math.round(Math.min(1, ratio) * 100)}%"></i></div>`; }

function inboxCard(items, mentions, today) {
  const c = inboxCounts(items);
  const founder = isFounder();
  const act = canEdit('leads', 'founder_decision') && founder;
  const visible = showAll ? items : items.slice(0, SHOW_ITEMS);
  const entity = { lead: 'lead', contract: 'contract', post: 'post' };
  const kindLabel = { lead: 'Lead', contract: 'Contract', post: 'LinkedIn post' };

  const buttons = (it) => {
    if (!act) return '';
    const b = (label, choice, cls = '') => `<button class="btn btn-sm ${cls}" data-decide="${esc(choice)}">${esc(label)}</button>`;
    if (it.kind === 'lead') return b('Approve', 'Approve', 'btn-primary') + b('Hold', 'Hold') + b('Reject', 'Reject');
    if (it.kind === 'contract') return b('Approve to send', 'approve', 'btn-primary');
    return b('Mark Ready', 'Ready', 'btn-primary') + b('Keep on Hold', 'Hold');
  };

  const row = (it) => {
    const last = commentsFor(entity[it.kind], it.id).slice(-1)[0];
    const rv = it.reviewed;
    return `<li class="inbox-item" data-kind="${it.kind}" data-id="${esc(it.id)}">
      <div class="ii-main">
        <div><span class="pill accent">${kindLabel[it.kind]}</span>
          <strong>${it.kind === 'lead' ? `<a href="#/leads/${esc(it.id)}">${esc(it.title)}</a>` : esc(it.title)}</strong>
          ${it.class ? `<span class="pill">${esc(classLabel(it.class))}</span>` : ''}
          ${it.consent ? '<span class="pill warn">Needs client consent</span>' : ''}
          ${it.status ? `<span class="pill">${esc(it.status)}</span>` : ''}</div>
        <div class="muted small">${esc(it.sub)}</div>
        <div class="small"><span class="${it.waitingDays >= 7 ? 'overdue' : 'muted'}">waiting ${it.waitingDays === 0 ? 'since today' : `${it.waitingDays} day${it.waitingDays === 1 ? '' : 's'}`}</span>
          ${rv ? `<span class="muted"> · reviewed by ${esc(nameOf(rv.by))} ${esc(timeAgo(rv.at))}</span>` : ''}</div>
        ${last ? `<div class="small msg" style="margin-top:6px"><span class="muted">${esc(nameOf(last.author_email))}:</span> ${withMentions(last.body)}</div>` : ''}
      </div>
      <div class="ii-actions">
        <div class="btns">${buttons(it)}
          ${founder && canComment() && !rv ? '<button class="btn btn-sm btn-ghost" data-act="review">Reviewed ✓</button>' : ''}</div>
        ${canComment() ? `<details class="small"><summary class="btn btn-sm btn-ghost">Comment</summary>
          <form class="stack comment-form" style="margin-top:6px"><textarea rows="2" aria-label="Comment on ${esc(it.title)}" placeholder="Add a comment (use @owner to notify)"></textarea>
          <div class="row end"><button class="btn btn-sm btn-primary">Post</button></div></form></details>` : ''}
      </div></li>`;
  };

  return `<section class="card wide" aria-labelledby="h-inbox">
    <div class="card-head"><h2 id="h-inbox">${founder ? 'Waiting on you' : 'Waiting on the founder'}
      <span class="pill ${c.total ? 'warn' : 'ok'}">${c.total}</span></h2>
      <span class="muted small">${c.lead} lead${c.lead === 1 ? '' : 's'} · ${c.contract} contract${c.contract === 1 ? '' : 's'} · ${c.post} post${c.post === 1 ? '' : 's'}</span></div>
    ${store.readOnly && founder ? '<p class="banner" style="margin:0 0 10px;border-radius:8px">Read-only mode is on. Switch it off in the top bar to approve or comment.</p>' : ''}
    ${mentions.length ? `<div class="notice mention-n card" style="margin-bottom:12px;box-shadow:none"><div class="card-head"><h3>Mentions for you (${mentions.length})</h3>
        <button class="btn btn-sm" data-act="mentions">Mark all read</button></div><ul class="plain">${mentions.map((m) => {
          const lead = m.entity_type === 'lead' ? leadById(m.entity_id) : null;
          return `<li class="msg"><div class="meta">${esc(nameOf(m.author_email))} · ${esc(timeAgo(m.created_at))}${lead ? ` · <a href="#/leads/${esc(lead.id)}">${esc(lead.company)}</a>` : ''}</div>${withMentions(m.body)}</li>`;
        }).join('')}</ul></div>` : ''}
    ${items.length ? `<ul class="plain inbox">${visible.map(row).join('')}</ul>
      ${items.length > visible.length ? `<p><button class="btn btn-sm" data-act="show-all">Show all ${items.length}</button></p>` : ''}
      ${showAll && items.length > SHOW_ITEMS ? '<p><button class="btn btn-sm btn-ghost" data-act="show-less">Show fewer</button></p>' : ''}
      ${c.lead > 0 ? '<p class="small"><button class="btn btn-sm btn-ghost" data-act="open-leads">Open these leads in the Leads tab →</button></p>' : ''}`
      : '<p class="empty">Nothing is waiting. 🎉</p>'}
  </section>`;
}

function render() {
  const today = todayIST();
  const items = inbox();
  const t = targets();
  const rt = revenueTarget();
  const signed = signedThisMonth(store.contracts, today);
  const live = liveMetrics();
  const wk = weekStart(today);
  const sumData = {
    leads: store.leads, contracts: store.contracts, posts: store.linkedin_posts, calls: store.call_log,
    counts: store.daily_counts, targets: t, revenueTarget: rt, inbox: items, today,
  };
  const summary = weeklySummary(sumData);
  const wkReview = reviewOf('weekly_summary', wk);
  const fun = funnel(store.leads, store.contracts);
  const byClass = pipelineByClass(store.leads);
  const maxClass = Math.max(1, ...byClass.map((c) => c.count));
  const act = weekActivity({ calls: store.call_log, counts: store.daily_counts, targets: t, today });
  const stuck = waitingContracts(store.contracts, today, 7);
  const due = postsDueToday(store.linkedin_posts, today);
  const lastDay = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate();
  const daysLeft = lastDay - Number(today.slice(8, 10));

  const trends = ['dials', 'emails', 'invites', 'contracts_sent'].map((k) => ({
    k, label: { dials: 'Dials', emails: 'Follow-up emails', invites: 'LinkedIn invites', contracts_sent: 'Contracts sent' }[k],
    series: snapshotSeries(store.daily_snapshots, today, live, k, trendDays),
  }));
  const dots = snapshotSeries(store.daily_snapshots, today, live, 'dials', 14).map((s) => {
    const m = s.day === today ? live : store.daily_snapshots.find((x) => x.day === s.day)?.metrics;
    const sc = dayScore(m, t);
    const cls = sc == null ? 'none' : sc >= 1 ? 'ok' : sc >= 0.6 ? 'warn' : 'bad';
    const txt = sc == null ? 'no data' : `${Math.round(sc * 100)}% of targets`;
    return `<li class="dot ${cls}" title="${esc(fmtDate(s.day))}: ${txt}"><span class="sr-only">${esc(fmtDate(s.day))}: ${txt}</span></li>`;
  }).join('');

  el.innerHTML = `
    <div class="page-head"><h1>Founder view <span class="muted small">${esc(new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }))}</span></h1>
      ${isFounder() ? '' : '<span class="pill accent">This is what the founder sees</span>'}</div>
    <div class="cards">
      <section class="card" aria-labelledby="h-rev">
        <div class="card-head"><h2 id="h-rev">Revenue this month</h2></div>
        <div class="big mono">${money(signed)} <span class="muted small">of</span> ${money(rt)}</div>
        ${bar(signed / rt, signed >= rt)}
        <p class="small muted">${Math.round((signed / rt) * 100)}% of target · ${daysLeft} day${daysLeft === 1 ? '' : 's'} left in the month · open pipeline ${money(pipelineValue(store.contracts))}</p>
        <label class="field" style="max-width:200px"><span>Monthly target ($)</span>
          <input type="number" min="0" step="1000" value="${rt}" data-revtarget ${canEdit('settings') ? '' : 'disabled'}></label>
      </section>

      <section class="card" aria-labelledby="h-week">
        <div class="card-head"><h2 id="h-week">Weekly update</h2></div>
        <pre class="summary" tabindex="0" aria-label="Weekly summary text">${esc(summary)}</pre>
        <div class="row" style="margin-top:8px">
          <button class="btn btn-primary btn-sm" data-act="copy">Copy weekly summary</button>
          ${isFounder() && canComment() && !wkReview ? '<button class="btn btn-sm" data-act="review-week">Mark as reviewed ✓</button>' : ''}
          ${wkReview ? `<span class="small muted">Reviewed by ${esc(nameOf(wkReview.reviewer))} ${esc(timeAgo(wkReview.at))}</span>` : '<span class="small muted">Not reviewed yet</span>'}
        </div>
      </section>

      ${inboxCard(items, isFounder() ? unreadMentions() : [], today)}

      <section class="card" aria-labelledby="h-fun">
        <div class="card-head"><h2 id="h-fun">Funnel</h2></div>
        ${fun.map((s) => `<div class="metric"><div><strong>${esc(s.label)}</strong>${s.pctOfPrev != null ? ` <span class="muted small">${s.pctOfPrev}% of previous</span>` : ''}</div>
          <strong class="mono">${s.count}</strong>${bar(s.count / Math.max(1, fun[0].count))}</div>`).join('')}
        <p class="small muted">A lead counts as far as its current class has reached.</p>
      </section>

      <section class="card" aria-labelledby="h-cls">
        <div class="card-head"><h2 id="h-cls">Pipeline by class</h2><span class="muted small">${store.leads.length} leads</span></div>
        ${byClass.filter((c) => c.count || c.code).map((c) => `<div class="classrow"><span class="small">${esc(c.code ? classLabel(c.code) : c.label)}</span>
          <span class="classbar" aria-hidden="true"><i style="width:${Math.round((c.count / maxClass) * 100)}%"></i></span><strong class="mono small">${c.count}</strong></div>`).join('')}
      </section>

      <section class="card" aria-labelledby="h-act">
        <div class="card-head"><h2 id="h-act">This week vs target</h2><span class="muted small">Mon–Fri targets</span></div>
        ${act.filter((r) => r.target).map((r) => `<div class="metric"><div><strong>${esc(r.label)}</strong></div>
          <span class="mono">${r.value} / ${r.target}</span>${bar(r.ratio, r.ratio >= 1)}</div>`).join('')}
      </section>

      <section class="card wide" aria-labelledby="h-trend">
        <div class="card-head"><h2 id="h-trend">Trends</h2>
          <div class="row"><button class="chip" data-trend="7" aria-pressed="${trendDays === 7}">7 days</button>
            <button class="chip" data-trend="30" aria-pressed="${trendDays === 30}">30 days</button></div></div>
        <div class="spark-grid">${trends.map((s) => `<div><div class="small muted">${esc(s.label)}</div>${sparkline(s.series, s.label)}</div>`).join('')}</div>
        <h3 style="margin:14px 0 6px">Last 14 days vs targets</h3>
        <ol class="dots" aria-label="Daily target score, oldest first">${dots}</ol>
        <p class="small muted"><span class="dot ok inline"></span> all targets hit · <span class="dot warn inline"></span> 60%+ · <span class="dot bad inline"></span> under 60% · <span class="dot none inline"></span> no data (weekends)</p>
      </section>

      <section class="card" aria-labelledby="h-stuck">
        <div class="card-head"><h2 id="h-stuck">Contracts waiting 7+ days</h2><span class="pill ${stuck.length ? 'danger' : 'ok'}">${stuck.length}</span></div>
        ${stuck.length ? `<ul class="plain">${stuck.map((c) => `<li><strong>${esc(c.company)}</strong> <span class="pill ${c.waiting >= 14 ? 'danger' : 'warn'}">${c.waiting} days</span>
          <div class="small muted">${esc(c.contract_id)} · ${esc(c.status)} · sent ${esc(fmtDate(c.sent_date))} · ${money((Number(c.unit_price) || 0) * (Number(c.volume) || 0))}</div></li>`).join('')}</ul>`
          : '<p class="empty">No contracts are stuck.</p>'}
      </section>

      <section class="card" aria-labelledby="h-posts">
        <div class="card-head"><h2 id="h-posts">LinkedIn posts due today</h2><span class="pill">${due.length}</span></div>
        ${due.length ? `<ul class="plain">${due.map((p) => `<li><strong class="mono">${esc(String(p.post_time).slice(0, 5))} IST</strong> · ${esc(p.account)}
          <span class="pill ${p.status === 'Ready' || p.status === 'Posted' ? 'ok' : 'warn'}">${esc(p.status)}</span>${p.needs_client_consent ? ' <span class="pill warn">Needs client consent</span>' : ''}
          <div class="small muted">${esc(p.topic || '')}</div></li>`).join('')}</ul>` : '<p class="empty">No posts scheduled for today.</p>'}
      </section>
    </div>`;
}

// ---- events ----------------------------------------------------------------------------------
const itemOf = (node) => {
  const li = node.closest('.inbox-item');
  return li ? inbox().find((i) => i.kind === li.dataset.kind && String(i.id) === li.dataset.id) : null;
};

async function onClick(e) {
  const t = e.target;
  const trend = t.closest('[data-trend]');
  if (trend) { trendDays = Number(trend.dataset.trend); return render(); }
  const dec = t.closest('[data-decide]');
  if (dec) {
    const it = itemOf(dec);
    if (!it) return;
    dec.disabled = true;
    try { await decide(it, dec.dataset.decide); toast(`${it.title}: ${dec.textContent.trim()}`); } catch { dec.disabled = false; }
    return;
  }
  const act = t.closest('[data-act]')?.dataset.act;
  if (!act) return;
  if (act === 'show-all') { showAll = true; render(); }
  else if (act === 'show-less') { showAll = false; render(); }
  else if (act === 'mentions') markMentionsRead();
  else if (act === 'open-leads') { sessionStorage.setItem('tracker.preset', 'needs'); location.hash = '#/leads'; }
  else if (act === 'review') { const it = itemOf(t); if (it) addReview(it.kind, it.id).then(() => toast('Marked as reviewed.')).catch(() => {}); }
  else if (act === 'review-week') addReview('weekly_summary', weekStart(todayIST())).then(() => toast('Weekly update marked as reviewed.')).catch(() => {});
  else if (act === 'copy') copySummary();
}

async function copySummary() {
  const text = $('.summary', el).textContent;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  toast('Weekly summary copied. Paste it anywhere.');
}

function onSubmit(e) {
  const form = e.target.closest('.comment-form');
  if (!form) return;
  e.preventDefault();
  const it = itemOf(form);
  const ta = $('textarea', form);
  const body = ta.value.trim();
  if (!it || !body) return;
  addComment(it.kind, it.id, body).then(() => { toast('Comment posted.'); form.closest('details').open = false; render(); }).catch(() => {});
}

function onChange(e) {
  if (e.target.matches('[data-revtarget]')) setSetting('revenue_target', Math.max(0, Number(e.target.value) || 0));
}
