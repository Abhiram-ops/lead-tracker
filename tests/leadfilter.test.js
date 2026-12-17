// Tests for Leads filtering, sorting and saved-filter matching.
import { filterLeads, sortLeads, emptyFilter, PRESETS, sameFilter, needsDecision } from '../js/utils/leadfilter.js';

const T = '2026-03-18';
let n = 0;
const L = (o) => ({ id: 'id' + n++, company: 'Co', class: '3a', priority: 2, next_action_date: null, ticket_over_5k: 'Unknown', ...o });
const names = (rows) => rows.map((l) => l.company);
const F = (o) => ({ ...emptyFilter(), ...o });

export const tests = [
  {
    name: 'filter: search matches company, contact, email and notes, ignoring case',
    run(a) {
      const rows = [L({ company: 'Acme Ltd' }), L({ company: 'B', contact: 'Priya Shah' }), L({ company: 'C', email: 'x@acme.io' }), L({ company: 'D', notes: 'ACME intro' }), L({ company: 'E' })];
      a.eq(names(filterLeads(rows, F({ q: 'acme' }), T)), ['Acme Ltd', 'C', 'D']);
      a.eq(names(filterLeads(rows, F({ q: 'priya' }), T)), ['B']);
    },
  },
  {
    name: 'filter: phone search works with or without + and spaces',
    run(a) {
      const rows = [L({ company: 'P', phone: '447700900123' }), L({ company: 'Q', phone: '12025550143' })];
      a.eq(names(filterLeads(rows, F({ q: '+44 7700 900123' }), T)), ['P']);
      a.eq(names(filterLeads(rows, F({ q: '555 0143' }), T)), ['Q']);
    },
  },
  {
    name: 'filter: multi-select classes, including "no class yet"',
    run(a) {
      const rows = [L({ company: 'A', class: '3a' }), L({ company: 'B', class: '4' }), L({ company: 'C', class: null }), L({ company: 'D', class: '9a' })];
      a.eq(names(filterLeads(rows, F({ classes: ['3a', '4'] }), T)), ['A', 'B']);
      a.eq(names(filterLeads(rows, F({ classes: [''] }), T)), ['C']);
    },
  },
  {
    name: 'filter: filters combine (AND)',
    run(a) {
      const rows = [L({ company: 'A', class: '3a', icp_fit: 'A', ticket_over_5k: 'Yes' }), L({ company: 'B', class: '3a', icp_fit: 'B', ticket_over_5k: 'Yes' }), L({ company: 'C', class: '3a', icp_fit: 'A', ticket_over_5k: 'No' })];
      a.eq(names(filterLeads(rows, F({ classes: ['3a'], icp: 'A', ticket: 'Yes' }), T)), ['A']);
    },
  },
  {
    name: 'filter: "needs founder decision" = live class and no decision yet',
    run(a) {
      const rows = [L({ company: 'A', class: '3a' }), L({ company: 'B', class: '3a', founder_decision: 'Approve' }), L({ company: 'C', class: '9a' }), L({ company: 'D', class: '4' }), L({ company: 'E', class: '2a' })];
      a.eq(names(filterLeads(rows, F({ decision: 'needs' }), T)), ['A', 'D']);
      a.ok(needsDecision(rows[0]) && !needsDecision(rows[1]));
      a.eq(names(filterLeads(rows, F({ decision: 'Approve' }), T)), ['B']);
    },
  },
  {
    name: 'filter: due buckets (overdue / today / next 7 days / no date)',
    run(a) {
      const rows = [L({ company: 'Late', next_action_date: '2026-03-10' }), L({ company: 'Now', next_action_date: T }), L({ company: 'Soon', next_action_date: '2026-03-22' }),
        L({ company: 'Far', next_action_date: '2026-04-30' }), L({ company: 'None' }), L({ company: 'DNC', class: '9a', next_action_date: '2026-03-01' })];
      a.eq(names(filterLeads(rows, F({ due: 'overdue' }), T)), ['Late']);
      a.eq(names(filterLeads(rows, F({ due: 'today' }), T)), ['Now']);
      a.eq(names(filterLeads(rows, F({ due: 'week' }), T)), ['Now', 'Soon']);
      a.eq(names(filterLeads(rows, F({ due: 'none' }), T)), ['None']);
    },
  },
  {
    name: 'sort: dates ascending with blanks last, in both directions',
    run(a) {
      const rows = [L({ company: 'None' }), L({ company: 'Late', next_action_date: '2026-03-20' }), L({ company: 'Early', next_action_date: '2026-03-01' })];
      a.eq(names(sortLeads(rows, { key: 'next_action_date', dir: 'asc' })), ['Early', 'Late', 'None']);
      a.eq(names(sortLeads(rows, { key: 'next_action_date', dir: 'desc' })), ['Late', 'Early', 'None']);
    },
  },
  {
    name: 'sort: class sorts naturally (2a < 3a < 4 < 5a < 9a), company case-insensitive',
    run(a) {
      const rows = ['9a', '4', '2a', '5a', '3a'].map((c) => L({ company: 'x', class: c }));
      a.eq(sortLeads(rows, { key: 'class', dir: 'asc' }).map((l) => l.class), ['2a', '3a', '4', '5a', '9a']);
      const cs = [L({ company: 'beta' }), L({ company: 'Alpha' }), L({ company: 'gamma' })];
      a.eq(names(sortLeads(cs, { key: 'company', dir: 'asc' })), ['Alpha', 'beta', 'gamma']);
    },
  },
  {
    name: 'saved chips: preset matches itself only when filters are identical',
    run(a) {
      const p = PRESETS.find((x) => x.id === 'positive');
      a.ok(sameFilter(F({ classes: ['3a', '3b', '3c', '3d'] }), p.f));
      a.ok(!sameFilter(F({ classes: ['3a', '3b', '3c', '3d'], icp: 'A' }), p.f));
      a.ok(!sameFilter(emptyFilter(), p.f));
    },
  },
];
