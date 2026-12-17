// Filtering and sorting for the Leads table. Pure functions, tested in tests/.
import { NEEDS_DECISION_CLASSES } from './constants.js';
import { isOverdue } from './queue.js';
import { addDays } from './dates.js';

export const emptyFilter = () => ({ q: '', classes: [], icp: '', ticket: '', decision: '', due: '' });

/** Built-in one-click filters (the "saved filter chips"). */
export const PRESETS = [
  { id: 'needs',    label: 'Needs founder decision', f: { decision: 'needs' } },
  { id: 'overdue',  label: 'Overdue',                f: { due: 'overdue' } },
  { id: 'positive', label: 'Positive (3a–3d)',       f: { classes: ['3a', '3b', '3c', '3d'] } },
  { id: 'booked',   label: 'Booked (4)',             f: { classes: ['4'] } },
  { id: 'held',     label: 'Held open (5a)',         f: { classes: ['5a'] } },
];

export const needsDecision = (l) => !l.founder_decision && NEEDS_DECISION_CLASSES.includes(l.class);

export function filterLeads(leads, f, today) {
  const q = (f.q || '').trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  return leads.filter((l) => {
    if (q) {
      const hay = [l.company, l.contact, l.title, l.email, l.country, l.notes, l.next_action, l.phone].join(' ').toLowerCase();
      if (!hay.includes(q) && !(digits.length >= 4 && (l.phone || '').includes(digits))) return false;
    }
    if (f.classes?.length && !f.classes.includes(l.class ?? '')) return false;
    if (f.icp && (f.icp === 'none' ? l.icp_fit : l.icp_fit !== f.icp)) return false;
    if (f.ticket && l.ticket_over_5k !== f.ticket) return false;
    if (f.decision) {
      if (f.decision === 'needs') { if (!needsDecision(l)) return false; }
      else if (f.decision === 'none') { if (l.founder_decision) return false; }
      else if (l.founder_decision !== f.decision) return false;
    }
    if (f.due) {
      const d = l.next_action_date;
      if (f.due === 'none' && d) return false;
      if (f.due === 'overdue' && !isOverdue(l, today)) return false;
      if (f.due === 'today' && d !== today) return false;
      if (f.due === 'week' && !(d && d >= today && d <= addDays(today, 7))) return false;
    }
    return true;
  });
}

const NULLS_LAST = new Set(['next_action_date', 'last_touch', 'class', 'icp_fit', 'founder_decision']);

export function sortLeads(leads, { key, dir }) {
  const sign = dir === 'desc' ? -1 : 1;
  return [...leads].sort((a, b) => {
    const x = a[key], y = b[key];
    const xe = x == null || x === '', ye = y == null || y === '';
    if (xe || ye) {
      if (xe && ye) return 0;
      return NULLS_LAST.has(key) ? (xe ? 1 : -1) : (xe ? -1 : 1) * sign; // blanks always last for dates/classes
    }
    const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
    return c * sign || String(a.id).localeCompare(String(b.id));
  });
}

export const isDefaultFilter = (f) => JSON.stringify(f) === JSON.stringify(emptyFilter());
export const sameFilter = (a, b) => JSON.stringify({ ...emptyFilter(), ...a }) === JSON.stringify({ ...emptyFilter(), ...b });
