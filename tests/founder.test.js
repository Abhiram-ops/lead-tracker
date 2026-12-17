// Tests for the Founder view maths, the decisions inbox and the weekly summary text.
import { signedThisMonth, pipelineValue, funnel, weekActivity, waitingContracts, snapshotSeries, dayScore, pipelineByClass, contractValue } from '../js/utils/founder.js';
import { buildInbox, inboxCounts } from '../js/utils/inbox.js';
import { weeklySummary } from '../js/utils/summary.js';

const T = '2026-03-18'; // a Wednesday; its week starts Monday 2026-03-16
const TARGETS = { dials: 60, emails: 20, invites: 25, posts: 1, chased: 5 };
let n = 0;
const L = (o) => ({ id: 'l' + n++, company: 'Co', class: '3a', created_at: '2026-03-01T10:00:00Z', ...o });
const C = (o) => ({ id: 'c' + n++, company: 'Deal', status: 'Sent', unit_price: 100, volume: 10, ...o });
const P = (o) => ({ id: 'p' + n++, post_date: T, post_time: '10:00:00', account: 'Company page', status: 'Draft', created_at: '2026-03-10T10:00:00Z', ...o });

export const tests = [
  {
    name: 'revenue: signed this month = price x volume of contracts signed in the month only',
    run(a) {
      const cs = [C({ status: 'Signed', signed_date: '2026-03-05' }), C({ status: 'Signed', signed_date: '2026-02-27', unit_price: 999 }),
        C({ status: 'Sent' }), C({ status: 'Signed', signed_date: '2026-03-10', unit_price: 50, volume: 4 })];
      a.eq(signedThisMonth(cs, T), 1000 + 200);
      a.eq(contractValue({ unit_price: '12.5', volume: 4 }), 50);
      a.eq(contractValue({}), 0);
    },
  },
  {
    name: 'pipeline value: only open contracts (Promised, Sent, Viewed)',
    run(a) {
      a.eq(pipelineValue([C({ status: 'Promised' }), C({ status: 'Viewed' }), C({ status: 'Signed' }), C({ status: 'Lost' })]), 2000);
    },
  },
  {
    name: 'funnel: counts stages cumulatively with % of previous stage',
    run(a) {
      const leads = [...Array(10).fill(0).map(() => L({ class: '2a' })), L({ class: '3a' }), L({ class: '3b' }), L({ class: '4' }), L({ class: '5a' }), L({ class: '9a' })];
      const f = funnel(leads, [C({ status: 'Signed', lead_id: 'x' })]);
      a.eq(f.map((s) => s.count), [15, 4, 2, 1, 1]);
      a.eq(f.map((s) => s.pctOfPrev), [null, 27, 50, 50, 100]);
    },
  },
  {
    name: 'funnel: empty data does not divide by zero',
    run(a) { a.eq(funnel([], []).map((s) => s.count), [0, 0, 0, 0, 0]); },
  },
  {
    name: 'pipeline by class: every class listed in order, plus "no class yet"',
    run(a) {
      const p = pipelineByClass([L({ class: '4' }), L({ class: '4' }), L({ class: null })]);
      a.eq(p.length, 16);
      a.eq(p.find((x) => x.code === '4').count, 2);
      a.eq(p.find((x) => x.code === '').count, 1);
    },
  },
  {
    name: 'week: counts Monday to today only; target = daily target x 5 working days',
    run(a) {
      const calls = [{ outcome: 'called', at: '2026-03-16T05:00:00Z' }, { outcome: 'called', at: '2026-03-18T05:00:00Z' },
        { outcome: 'snooze', at: '2026-03-17T05:00:00Z' }, { outcome: 'called', at: '2026-03-13T05:00:00Z' }];
      const counts = [{ day: '2026-03-16', metric: 'emails', value: 7 }, { day: '2026-03-18', metric: 'emails', value: 3 }, { day: '2026-03-15', metric: 'emails', value: 99 }];
      const w = weekActivity({ calls, counts, targets: TARGETS, today: T });
      a.eq(w.find((r) => r.key === 'dials'), { key: 'dials', label: 'Dials', value: 2, target: 300, ratio: 2 / 300 });
      a.eq(w.find((r) => r.key === 'emails').value, 10);
      a.eq(w.find((r) => r.key === 'emails').target, 100);
    },
  },
  {
    name: 'contracts waiting: Sent/Viewed for 7+ days, longest first; signed and recent ones excluded',
    run(a) {
      const cs = [C({ company: 'A', sent_date: '2026-03-10' }), C({ company: 'B', sent_date: '2026-03-01', status: 'Viewed' }),
        C({ company: 'C', sent_date: '2026-03-15' }), C({ company: 'D', sent_date: '2026-03-01', status: 'Signed' }), C({ company: 'E', sent_date: null })];
      const w = waitingContracts(cs, T);
      a.eq(w.map((c) => [c.company, c.waiting]), [['B', 17], ['A', 8]]);
    },
  },
  {
    name: 'trends: 7-day series ends today with live numbers; missing days are null',
    run(a) {
      const snaps = [{ day: '2026-03-17', metrics: { dials: 40 } }, { day: '2026-03-15', metrics: { dials: 10 } }];
      const s = snapshotSeries(snaps, T, { dials: 22 }, 'dials', 7);
      a.eq(s.length, 7);
      a.eq([s[0].day, s[6].day], ['2026-03-12', T]);
      a.eq(s.map((x) => x.value), [null, null, 10, null, 40, 22].slice(0, 0).concat([null, null, null, 10, null, 40, 22]));
    },
  },
  {
    name: 'day score: hitting every target = 100%, no data = null',
    run(a) {
      a.eq(dayScore({ dials: 60, emails: 20, invites: 25, posts: 1, chased: 5 }, TARGETS), 1);
      a.eq(dayScore(undefined, TARGETS), null);
    },
  },
  {
    name: 'inbox: lead needs a decision only in a live class and until one is set',
    run(a) {
      const leads = [L({ id: 'a', class: '3a' }), L({ id: 'b', class: '3a', founder_decision: 'Hold' }), L({ id: 'c', class: '9a' }), L({ id: 'd', class: '2a' })];
      a.eq(buildInbox({ leads, contracts: [], posts: [], today: T }).map((i) => i.id), ['a']);
    },
  },
  {
    name: 'inbox: contracts need approval only while Promised and unapproved',
    run(a) {
      const cs = [C({ id: 'x', status: 'Promised' }), C({ id: 'y', status: 'Promised', approved_to_send: true }), C({ id: 'z', status: 'Sent' })];
      a.eq(buildInbox({ leads: [], contracts: cs, posts: [], today: T }).map((i) => i.id), ['x']);
    },
  },
  {
    name: 'inbox: posts on Hold, or drafts needing client consent, from today on',
    run(a) {
      const ps = [P({ id: '1', status: 'Hold for verification' }), P({ id: '2', needs_client_consent: true }), P({ id: '3', status: 'Ready' }),
        P({ id: '4', status: 'Hold for verification', post_date: '2026-03-01' }), P({ id: '5', status: 'Draft' }), P({ id: '6', status: 'Posted', needs_client_consent: true })];
      a.eq(buildInbox({ leads: [], contracts: [], posts: ps, today: T }).map((i) => i.id).sort(), ['1', '2']);
    },
  },
  {
    name: 'inbox: oldest first, waiting days from the class change, reviewed-by attached',
    run(a) {
      const leads = [L({ id: 'new', class: '3a', created_at: '2026-03-17T00:00:00Z' }), L({ id: 'old', class: '4', created_at: '2026-02-01T00:00:00Z' })];
      const activity = [{ lead_id: 'old', field: 'class', new_value: '4', at: '2026-03-08T10:00:00Z' }];
      const reviews = [{ entity_type: 'lead', entity_id: 'old', reviewer: 'f@x', at: '2026-03-10T10:00:00Z' }];
      const inbox = buildInbox({ leads, contracts: [], posts: [], reviews, activity, today: T });
      a.eq(inbox.map((i) => i.id), ['old', 'new']);
      a.eq(inbox[0].waitingDays, 10);
      a.eq(inbox[0].reviewed, { by: 'f@x', at: '2026-03-10T10:00:00Z' });
      a.eq(inbox[1].reviewed, null);
      a.eq(inboxCounts(inbox), { total: 2, lead: 2, contract: 0, post: 0 });
    },
  },
  {
    name: 'summary: plain text with the key numbers, company names but no emails or phones',
    run(a) {
      const leads = [L({ class: '3a', email: 'secret@person.com', phone: '447700900123' })];
      const contracts = [C({ company: 'Acme', status: 'Signed', signed_date: '2026-03-05' }), C({ company: 'Slowco', sent_date: '2026-03-02' })];
      const inbox = buildInbox({ leads, contracts: [], posts: [], today: T });
      const text = weeklySummary({ leads, contracts, posts: [P({ topic: 'Case study', status: 'Ready' })], calls: [], counts: [], targets: TARGETS, revenueTarget: 40000, inbox, today: T });
      a.ok(text.includes('$1,000 signed this month of $40,000 target (3%)'), text);
      a.ok(text.includes('Slowco (16d)'));
      a.ok(text.includes('Case study'));
      a.ok(text.includes('Waiting on you (1): 1 lead decision'));
      a.ok(!/secret@person|447700900123/.test(text), 'must not leak contact details');
    },
  },
];
