// LinkedIn posts: the content calendar. The owner plans and publishes; the founder can put a post on Hold or mark it Ready.
import { canEdit, isFounder, isOwner, patchRow } from '../state.js';
import { esc, toast } from '../utils/ui.js';
import { todayIST, fmtDate } from '../utils/dates.js';
import {
  POST_ACCOUNTS, POST_STATUSES, POST_FILTERS, filterPosts, needsAttention, statusWarnings, validatePost,
} from '../utils/linkedin.js';
import { createRecordView } from './records.js';

const STATUS_PILL = { Draft: '', 'Hold for verification': 'warn', Ready: 'ok', Posted: 'accent' };
const hhmm = (t) => String(t || '').slice(0, 5);
const dayName = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });

// Founder can only pick Hold or Ready (the database enforces this too).
const statusOptions = (row) => {
  const all = POST_STATUSES.map((s) => [s, s]);
  return isFounder() ? all.filter(([s]) => ['Hold for verification', 'Ready'].includes(s) || s === row.status) : all;
};

const statusBox = (p) => {
  const founderCan = isFounder() && canEdit('linkedin_posts', 'status') && p.status !== 'Posted';
  const ownerCan = isOwner() && p.status !== 'Posted';
  return `<section class="card" style="box-shadow:none"><div class="card-head"><h3>Status</h3>
      <span class="pill ${STATUS_PILL[p.status] || ''}">${esc(p.status)}</span></div>
    ${p.needs_client_consent ? '<p class="small"><span class="pill warn">Needs client consent</span> Do not post until the client has agreed.</p>' : ''}
    ${p.checks_required ? `<p class="small muted">Checks: ${esc(p.checks_required)}</p>` : ''}
    <div class="btns">
      ${founderCan ? `${p.status !== 'Ready' ? '<button class="btn btn-sm btn-primary" data-act="ready">Mark Ready</button>' : ''}
        ${p.status !== 'Hold for verification' ? '<button class="btn btn-sm" data-act="hold">Put on Hold</button>' : ''}` : ''}
      ${ownerCan ? '<button class="btn btn-sm btn-primary" data-act="posted">Mark as posted</button>' : ''}
    </div></section>`;
};

const setStatus = async (p, status) => {
  await patchRow('linkedin_posts', p.id, { status });
  statusWarnings(p, status).forEach((m) => toast(m, { kind: 'warn', ms: 7000 }));
};

const view = createRecordView({
  route: 'linkedin', table: 'linkedin_posts', entity: 'post', noun: 'post', title: 'LinkedIn posts',
  importKey: 'linkedin_posts', defaultFilter: 'upcoming', filters: POST_FILTERS,
  searchHint: 'Topic, caption, account…',
  chipCount: (all, chip, today) => all.filter((p) => chip.test(p, today)).length,
  filter: filterPosts,
  titleOf: (p) => p.topic || `${p.account} · ${p.post_date}`,
  groupBy: (p) => `${dayName(p.post_date)} ${fmtDate(p.post_date)}${p.post_date === todayIST() ? ' · today' : ''}`,
  summary: (rows) => {
    const n = rows.filter(needsAttention).length;
    return `${rows.length} post${rows.length === 1 ? '' : 's'}${n ? ` · ${n} need attention` : ''} · times are IST`;
  },
  columns: [
    { label: 'Time (IST)', cell: (p) => `<span class="mono">${esc(hhmm(p.post_time))}</span>` },
    { label: 'Account', cell: (p) => esc(p.account) },
    { label: 'Topic', cell: (p) => `<strong>${esc(p.topic || '—')}</strong>${p.published_url ? ` <a href="${esc(p.published_url)}" target="_blank" rel="noopener noreferrer">link</a>` : ''}` },
    { label: 'Status', cell: (p) => `<span class="pill ${STATUS_PILL[p.status] || ''}">${esc(p.status)}</span>` },
    { label: 'Checks', cell: (p) => `${p.needs_client_consent ? '<span class="pill warn">Needs client consent</span> ' : ''}<span class="small muted">${esc(p.checks_required || '')}</span>` },
  ],
  newRow: () => ({ post_date: todayIST(), post_time: '09:00', account: POST_ACCOUNTS[0], status: 'Draft', needs_client_consent: false }),
  fields: () => [
    ['post_date', 'Date', { type: 'date' }],
    ['post_time', 'Time (IST)', { type: 'time', get: (p) => hhmm(p.post_time) }],
    ['account', 'Account', { options: POST_ACCOUNTS.map((a) => [a, a]) }],
    ['status', 'Status', { options: statusOptions }],
    ['topic', 'Topic', { full: true }],
    ['needs_client_consent', 'Needs client consent', { options: [['no', 'No'], ['yes', 'Yes']], get: (p) => (p.needs_client_consent ? 'yes' : 'no') }],
    ['checks_required', 'Checks required', { hint: 'e.g. fact-check numbers, logo permission' }],
    ['caption', 'Caption', { full: true, area: true, rows: 6 }],
    ['asset_url', 'Image / asset link', { full: true, type: 'url' }],
    ['published_url', 'Published link', { full: true, type: 'url' }],
  ],
  normalize(k, raw) {
    const v = typeof raw === 'string' ? raw.trim() : raw;
    if (k === 'needs_client_consent') return { value: v === 'yes' };
    if (k === 'post_time') return /^\d{2}:\d{2}/.test(v) ? { value: v.slice(0, 5) + ':00' } : { error: 'Pick a time (IST)' };
    if (k === 'post_date') return /^\d{4}-\d{2}-\d{2}$/.test(v) ? { value: v } : { error: 'Pick a date' };
    if ((k === 'asset_url' || k === 'published_url') && v && !/^https?:\/\/\S+$/i.test(v)) return { error: 'Must start with http:// or https://' };
    return { value: v === '' ? null : v };
  },
  validate: (p) => validatePost(p),
  warn: (k, value, row) => (k === 'status' ? statusWarnings(row, value) : []),
  extra: statusBox,
  actions: {
    ready: (p) => setStatus(p, 'Ready'),
    hold: (p) => setStatus(p, 'Hold for verification'),
    posted: (p) => setStatus(p, 'Posted'),
  },
});

export const { mount, params, unmount, focusSearch, newRecord, openId } = view;
