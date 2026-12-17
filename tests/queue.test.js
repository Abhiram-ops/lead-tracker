// Tests for the call queue and daily progress. Each test is { name, run(assert) }.
import { buildQueue, isOverdue, outcomePatch, snoozePatch, countDials, dailyProgress } from '../js/utils/queue.js';
import { addDays, daysBetween, weekStart, dayOf } from '../js/utils/dates.js';

const T = '2026-03-18';
const L = (o) => ({ id: Math.random().toString(36).slice(2), company: 'Co', class: '3a', priority: 2, next_action_date: T, ...o });

export const tests = [
  {
    name: 'queue: only leads due today or earlier',
    run(a) {
      const q = buildQueue([L({ company: 'Past', next_action_date: '2026-03-10' }), L({ company: 'Today' }),
        L({ company: 'Future', next_action_date: '2026-03-19' }), L({ company: 'NoDate', next_action_date: null })], T);
      a.eq(q.map((l) => l.company), ['Past', 'Today']);
    },
  },
  {
    name: 'queue: sorted by due date, then priority, then company',
    run(a) {
      const q = buildQueue([
        L({ company: 'B', next_action_date: T, priority: 2 }),
        L({ company: 'A', next_action_date: T, priority: 2 }),
        L({ company: 'C', next_action_date: T, priority: 1 }),
        L({ company: 'Old', next_action_date: '2026-03-01', priority: 3 }),
      ], T);
      a.eq(q.map((l) => l.company), ['Old', 'C', 'A', 'B']);
    },
  },
  {
    name: 'queue: 9a / 9b / 9c never appear, however overdue',
    run(a) {
      const q = buildQueue(['9a', '9b', '9c', '8', null].map((c, i) => L({ company: 'X' + i, class: c, next_action_date: '2026-01-01' })), T);
      a.eq(q.map((l) => l.company), ['X3', 'X4']);
    },
  },
  {
    name: 'queue: limited to 10 by default, custom limit respected',
    run(a) {
      const many = Array.from({ length: 25 }, (_, i) => L({ company: 'C' + String(i).padStart(2, '0') }));
      a.eq(buildQueue(many, T).length, 10);
      a.eq(buildQueue(many, T, 3).length, 3);
    },
  },
  {
    name: 'overdue: past due is overdue, due today is not, 9x is never overdue',
    run(a) {
      a.ok(isOverdue(L({ next_action_date: '2026-03-17' }), T));
      a.ok(!isOverdue(L({ next_action_date: T }), T));
      a.ok(!isOverdue(L({ next_action_date: '2026-03-01', class: '9a' }), T));
    },
  },
  {
    name: 'buttons: no answer -> tomorrow, voicemail -> +2d, called -> +3d',
    run(a) {
      a.eq(outcomePatch('no_answer', L(), T).next_action_date, '2026-03-19');
      a.eq(outcomePatch('voicemail', L(), T).next_action_date, '2026-03-20');
      a.eq(outcomePatch('called', L(), T).next_action_date, '2026-03-21');
    },
  },
  {
    name: 'buttons: booked -> class 4 and leaves the queue; not interested -> 9b',
    run(a) {
      const b = outcomePatch('booked', L(), T);
      a.eq([b.class, b.next_action_date], ['4', null]);
      const n = outcomePatch('not_interested', L({ next_action: 'x' }), T);
      a.eq([n.class, n.next_action_date, n.next_action], ['9b', null, null]);
    },
  },
  {
    name: 'buttons: a custom next action is never overwritten',
    run(a) {
      a.eq(outcomePatch('no_answer', L({ next_action: 'Send proposal' }), T).next_action, undefined);
      a.eq(outcomePatch('no_answer', L({ next_action: '' }), T).next_action, 'Call again');
    },
  },
  {
    name: 'snooze: +1d / +3d / +7d move only the date',
    run(a) {
      a.eq(snoozePatch(1, T), { next_action_date: '2026-03-19' });
      a.eq(snoozePatch(3, T), { next_action_date: '2026-03-21' });
      a.eq(snoozePatch(7, T), { next_action_date: '2026-03-25' });
    },
  },
  {
    name: 'snoozed lead drops out of the queue until its new date',
    run(a) {
      const lead = L();
      a.eq(buildQueue([lead], T).length, 1);
      const snoozed = { ...lead, ...snoozePatch(3, T) };
      a.eq(buildQueue([snoozed], T).length, 0);
      a.eq(buildQueue([snoozed], '2026-03-21').length, 1);
    },
  },
  {
    name: 'dials: counts calls today in IST, ignores snoozes and other days',
    run(a) {
      const calls = [
        { outcome: 'called', at: '2026-03-18T04:00:00Z', by_email: 'a@x' },
        { outcome: 'voicemail', at: '2026-03-18T10:00:00Z', by_email: 'a@x' },
        { outcome: 'snooze', at: '2026-03-18T10:00:00Z', by_email: 'a@x' },
        { outcome: 'called', at: '2026-03-17T04:00:00Z', by_email: 'a@x' },
        { outcome: 'called', at: '2026-03-18T05:00:00Z', by_email: 'b@x' },
      ];
      a.eq(countDials(calls, '2026-03-18'), 3);
      a.eq(countDials(calls, '2026-03-18', 'a@x'), 2);
    },
  },
  {
    name: 'dials: 23:00 UTC on the 17th is already the 18th in IST',
    run(a) {
      a.eq(dayOf('2026-03-17T23:00:00Z'), '2026-03-18');
      a.eq(dayOf('2026-03-17T17:00:00Z'), '2026-03-17');
    },
  },
  {
    name: 'progress: caps each metric at 100% and averages the rest',
    run(a) {
      const p = dailyProgress({ dials: 120, emails: 10, invites: 0, posts: 1, chased: 0 },
        { dials: 60, emails: 20, invites: 25, posts: 1, chased: 5 });
      a.eq(p.rows.find((r) => r.key === 'dials').ratio, 1);
      a.near(p.overall, (1 + 0.5 + 0 + 1 + 0) / 5);
    },
  },
  {
    name: 'progress: a target of 0 is ignored, not a divide-by-zero',
    run(a) {
      const p = dailyProgress({ dials: 30 }, { dials: 60, emails: 0, invites: 0, posts: 0, chased: 0 });
      a.near(p.overall, 0.5);
    },
  },
  {
    name: 'dates: addDays crosses month/year/leap boundaries',
    run(a) {
      a.eq(addDays('2026-12-31', 1), '2027-01-01');
      a.eq(addDays('2028-02-28', 1), '2028-02-29');
      a.eq(addDays('2026-03-01', -1), '2026-02-28');
      a.eq(daysBetween('2026-03-18', '2026-03-25'), 7);
      a.eq(weekStart('2026-03-18'), '2026-03-16'); // Wednesday -> Monday
    },
  },
];
