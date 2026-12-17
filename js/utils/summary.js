// Plain-text weekly update, for "Copy weekly summary" (and later the optional chat digest).
// Contains counts and company names only: never emails or phone numbers.
import { fmtDate, weekStart } from './dates.js';
import {
  signedThisMonth, pipelineValue, funnel, weekActivity, waitingContracts, postsDueToday,
} from './founder.js';
import { inboxCounts } from './inbox.js';

const money = (n) => '$' + Math.round(n).toLocaleString('en-US');
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');

export function weeklySummary({ leads, contracts, posts, calls, counts, targets, revenueTarget, inbox, today }) {
  const signed = signedThisMonth(contracts, today);
  const act = weekActivity({ calls, counts, targets, today });
  const stages = funnel(leads, contracts);
  const stuck = waitingContracts(contracts, today, 7);
  const due = postsDueToday(posts, today);
  const c = inboxCounts(inbox);
  const lines = [];

  lines.push(`Weekly update · week of ${fmtDate(weekStart(today))} (to ${fmtDate(today)})`, '');
  lines.push(`Revenue: ${money(signed)} signed this month of ${money(revenueTarget)} target (${pct(signed, revenueTarget)}). `
    + `Open pipeline: ${money(pipelineValue(contracts))}.`, '');
  lines.push('This week vs target:');
  for (const r of act) if (r.target) lines.push(`  • ${r.label}: ${r.value} / ${r.target} (${pct(r.value, r.target)})`);
  lines.push('', 'Funnel: ' + stages.map((s) => `${s.label} ${s.count}`).join(' → '), '');
  lines.push(stuck.length
    ? `Contracts waiting 7+ days (${stuck.length}): ${stuck.map((x) => `${x.company} (${x.waiting}d)`).join(', ')}`
    : 'Contracts waiting 7+ days: none');
  lines.push(due.length
    ? `Posts due today (${due.length}): ${due.map((p) => `${String(p.post_time).slice(0, 5)} ${p.account} – ${p.topic || 'post'} [${p.status}]`).join('; ')}`
    : 'Posts due today: none');
  lines.push('', c.total
    ? `Waiting on you (${c.total}): ${c.lead} lead decision${c.lead === 1 ? '' : 's'}, ${c.contract} contract approval${c.contract === 1 ? '' : 's'}, ${c.post} post${c.post === 1 ? '' : 's'}.`
    : 'Waiting on you: nothing.');
  return lines.join('\n');
}
