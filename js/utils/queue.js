// "Call next" queue and daily-progress maths. Pure functions (no DOM, no network)
// so they can be tested in tests/.
import { NEVER_CALL, OUTCOMES, METRICS } from './constants.js';
import { addDays, dayOf } from './dates.js';

const prio = (l) => l.priority ?? 2;

/** Order: due date (oldest first), then priority (1 = highest), then company name. */
export function compareDue(a, b) {
  if (a.next_action_date !== b.next_action_date) return a.next_action_date < b.next_action_date ? -1 : 1;
  if (prio(a) !== prio(b)) return prio(a) - prio(b);
  const byName = (a.company || '').localeCompare(b.company || '');
  return byName || String(a.id).localeCompare(String(b.id));
}

/** Leads due today or earlier, never a do-not-contact / bounced / negative one. */
export function buildQueue(leads, today, limit = 10) {
  return leads
    .filter((l) => l.next_action_date && l.next_action_date <= today && !NEVER_CALL.includes(l.class))
    .sort(compareDue)
    .slice(0, limit);
}

export const isOverdue = (lead, today) =>
  !!lead.next_action_date && lead.next_action_date < today && !NEVER_CALL.includes(lead.class);

/** The lead changes caused by pressing a queue button (not including snooze). */
export function outcomePatch(outcome, lead, today, nowIso = new Date().toISOString()) {
  const o = OUTCOMES[outcome];
  if (!o) throw new Error(`Unknown outcome: ${outcome}`);
  const patch = {
    last_touch: nowIso,
    next_action_date: o.days == null ? null : addDays(today, o.days),
  };
  if (o.setClass) patch.class = o.setClass;
  if (outcome === 'not_interested') patch.next_action = null;
  else if (outcome === 'booked') patch.next_action = o.next;
  else if (!lead.next_action) patch.next_action = o.next; // never overwrite a custom next action
  return patch;
}

export const snoozePatch = (days, today) => ({ next_action_date: addDays(today, days) });

/** Calls made on a given day (snoozes are not dials). Optionally only by one person. */
export function countDials(callLog, day, byEmail) {
  return callLog.filter((c) => c.outcome !== 'snooze' && dayOf(c.at) === day && (!byEmail || c.by_email === byEmail)).length;
}

/** done/target per metric plus an overall 0..1 score (each metric capped at 100%). */
export function dailyProgress(done, targets) {
  const rows = METRICS.map(({ key, label }) => {
    const target = Number(targets[key]) || 0;
    const value = Number(done[key]) || 0;
    return { key, label, value, target, ratio: target > 0 ? Math.min(1, value / target) : 1 };
  });
  const counted = rows.filter((r) => r.target > 0);
  const overall = counted.length ? counted.reduce((s, r) => s + r.ratio, 0) / counted.length : 0;
  return { rows, overall };
}
