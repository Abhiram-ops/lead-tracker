// Numbers for the Founder view. Pure functions (no DOM, no network), tested in tests/.
import { CLASSES, METRICS } from './constants.js';
import { addDays, dayOf, daysBetween, weekStart } from './dates.js';
import { dailyProgress } from './queue.js';

export const WORKDAYS_PER_WEEK = 5; // weekly target = daily target x this

// Funnel stages are "has reached at least this stage", judged from a lead's current class.
// (A lead that was positive and later became "8 Not a fit" no longer counts as positive.)
export const POSITIVE = ['3a', '3b', '3c', '3d', '4', '5a', '5b', '5c'];
export const BOOKED = ['4', '5a', '5b', '5c'];
export const HELD = ['5a', '5b', '5c'];

export const OPEN_CONTRACT = ['Promised', 'Sent', 'Viewed'];

export const contractValue = (c) => (Number(c.unit_price) || 0) * (Number(c.volume) || 0);

export function signedThisMonth(contracts, today) {
  const month = today.slice(0, 7);
  return contracts
    .filter((c) => c.status === 'Signed' && c.signed_date && c.signed_date.startsWith(month) && c.signed_date <= today)
    .reduce((s, c) => s + contractValue(c), 0);
}

export const pipelineValue = (contracts) =>
  contracts.filter((c) => OPEN_CONTRACT.includes(c.status)).reduce((s, c) => s + contractValue(c), 0);

/** [{ code, label, count }] for every class, in order, plus leads with no class. */
export function pipelineByClass(leads) {
  const n = {};
  for (const l of leads) n[l.class || ''] = (n[l.class || ''] || 0) + 1;
  return [...CLASSES.map((c) => ({ code: c.code, label: c.label, count: n[c.code] || 0 })),
    { code: '', label: 'No class yet', count: n[''] || 0 }];
}

/** Leads -> positive -> booked -> held -> signed, with the % that made it from the previous stage. */
export function funnel(leads, contracts) {
  const count = (set) => leads.filter((l) => set.includes(l.class)).length;
  const signed = new Set(contracts.filter((c) => c.status === 'Signed').map((c) => c.lead_id || c.id)).size;
  const stages = [
    { key: 'leads', label: 'Leads', count: leads.length },
    { key: 'positive', label: 'Positive', count: count(POSITIVE) },
    { key: 'booked', label: 'Booked', count: count(BOOKED) },
    { key: 'held', label: 'Held', count: count(HELD) },
    { key: 'signed', label: 'Signed', count: signed },
  ];
  return stages.map((s, i) => ({ ...s, pctOfPrev: i === 0 || !stages[i - 1].count ? null : Math.round((s.count / stages[i - 1].count) * 100) }));
}

/** This week (Monday to today, IST): done so far vs. target for the working week. */
export function weekActivity({ calls, counts, targets, today }) {
  const from = weekStart(today);
  const inWeek = (d) => d >= from && d <= today;
  const done = {
    dials: calls.filter((c) => c.outcome !== 'snooze' && inWeek(dayOf(c.at))).length,
  };
  for (const m of METRICS) {
    if (m.key !== 'dials') done[m.key] = counts.filter((c) => c.metric === m.key && inWeek(c.day)).reduce((s, c) => s + c.value, 0);
  }
  return METRICS.map(({ key, label }) => {
    const target = (Number(targets[key]) || 0) * WORKDAYS_PER_WEEK;
    return { key, label, value: done[key] || 0, target, ratio: target ? Math.min(1, (done[key] || 0) / target) : 1 };
  });
}

/** Sent or viewed but not signed for `days` or more. Longest wait first. */
export function waitingContracts(contracts, today, days = 7) {
  return contracts
    .filter((c) => ['Sent', 'Viewed'].includes(c.status) && c.sent_date && daysBetween(c.sent_date, today) >= days)
    .map((c) => ({ ...c, waiting: daysBetween(c.sent_date, today) }))
    .sort((a, b) => b.waiting - a.waiting);
}

export const postsDueToday = (posts, today) =>
  posts.filter((p) => p.post_date === today).sort((a, b) => String(a.post_time).localeCompare(String(b.post_time)));

/** Last n days ending today, one value per day. Today uses live numbers; missing days are null. */
export function snapshotSeries(snapshots, today, liveMetrics, key, n) {
  const byDay = new Map(snapshots.map((s) => [s.day, s.metrics]));
  return Array.from({ length: n }, (_, i) => {
    const day = addDays(today, i - (n - 1));
    const m = day === today ? liveMetrics : byDay.get(day);
    return { day, value: m && m[key] != null ? Number(m[key]) : null };
  });
}

/** 0..1: how much of that day's targets were hit (null if the day has no data). */
export function dayScore(metrics, targets) {
  if (!metrics) return null;
  return dailyProgress(metrics, targets).overall;
}
