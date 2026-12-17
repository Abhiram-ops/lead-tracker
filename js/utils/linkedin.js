// LinkedIn post helpers. Pure, tested in tests/.
import { addDays } from './dates.js';

export const POST_ACCOUNTS = ['Company page', 'Aman profile'];
export const POST_STATUSES = ['Draft', 'Hold for verification', 'Ready', 'Posted'];

/** A post that someone still has to look at: on hold, or a draft/ready post that needs the client's consent. */
export const needsAttention = (p) =>
  p.status === 'Hold for verification' || (!!p.needs_client_consent && ['Draft', 'Ready'].includes(p.status));

export const POST_FILTERS = [
  { id: 'upcoming', label: 'Upcoming', test: (p, today) => p.post_date >= today && p.status !== 'Posted' },
  { id: 'attention', label: 'Needs attention', test: (p, today) => p.post_date >= today && needsAttention(p) },
  { id: 'week', label: 'Next 7 days', test: (p, today) => p.post_date >= today && p.post_date <= addDays(today, 6) },
  { id: 'posted', label: 'Posted', test: (p) => p.status === 'Posted' },
  { id: 'all', label: 'All', test: () => true },
];

const byWhen = (a, b) => `${a.post_date} ${a.post_time}`.localeCompare(`${b.post_date} ${b.post_time}`);

export function filterPosts(posts, { filter = 'upcoming', q = '' }, today) {
  const f = POST_FILTERS.find((x) => x.id === filter) || POST_FILTERS[0];
  const needle = q.trim().toLowerCase();
  const list = posts
    .filter((p) => f.test(p, today))
    .filter((p) => !needle || [p.topic, p.caption, p.account, p.checks_required].some((v) => String(v || '').toLowerCase().includes(needle)))
    .sort(byWhen);
  return filter === 'posted' || filter === 'all' ? list.reverse() : list;
}

/** Group sorted posts by date: [{ date, posts }] */
export function groupByDate(posts) {
  const out = [];
  for (const p of posts) {
    const last = out[out.length - 1];
    if (last && last.date === p.post_date) last.posts.push(p); else out.push({ date: p.post_date, posts: [p] });
  }
  return out;
}

/** Warnings to show (not block) when changing a post's status. */
export function statusWarnings(post, status) {
  const w = [];
  if (['Ready', 'Posted'].includes(status) && post.needs_client_consent) w.push('This post needs the client’s consent. Make sure you have it.');
  if (status === 'Ready' && !String(post.caption || '').trim()) w.push('The caption is empty.');
  if (status === 'Posted' && !String(post.published_url || '').trim()) w.push('No published link saved yet.');
  return w;
}

export function validatePost(p) {
  const e = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.post_date || ''))) e.post_date = 'Pick a date';
  if (!/^\d{2}:\d{2}/.test(String(p.post_time || ''))) e.post_time = 'Pick a time (IST)';
  if (!POST_ACCOUNTS.includes(p.account)) e.account = 'Pick an account';
  for (const f of ['asset_url', 'published_url']) {
    if (p[f] && !/^https?:\/\/\S+$/i.test(p[f])) e[f] = 'Must start with http:// or https://';
  }
  return e;
}
