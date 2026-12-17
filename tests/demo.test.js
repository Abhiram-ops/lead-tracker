// "Load / remove demo data": what gets created, and that removal can only ever match exact demo rows.
import { planDemo, findDemoRows } from '../js/utils/demoload.js';
import { readFileSync } from 'node:fs';

const demo = JSON.parse(readFileSync(new URL('../data/demo.json', import.meta.url), 'utf8'));
const T = '2026-03-18';

export const tests = [
  {
    name: 'demo: every demo lead is fake (example.com email, fictional phone) and dates are relative to today',
    run(a) {
      const plan = planDemo(demo, T);
      a.eq(plan.leads.length, 24);
      for (const { row } of plan.leads) {
        a.ok(/@example\.com$/.test(row.email), row.email);
        a.ok(/^447700900|^1202555/.test(row.phone), row.phone);
      }
      const first = plan.leads[0].row;
      a.eq(first.next_action_date, '2026-03-15'); // next_in: -3
    },
  },
  {
    name: 'demo: contracts point at demo leads, posts are scheduled from today',
    run(a) {
      const plan = planDemo(demo, T);
      a.ok(plan.contracts.length >= 4 && plan.posts.length >= 4);
      const keys = new Set(plan.leads.map((l) => l.key));
      a.ok(plan.contracts.every((c) => keys.has(c.lead)));
      a.ok(plan.posts.some((p) => p.row.post_date === T));
      a.ok(plan.posts.every((p) => /^\d{2}:\d{2}:00$/.test(p.row.post_time)));
    },
  },
  {
    name: 'demo removal: matches only exact demo emails, company names and captions, never your own rows',
    run(a) {
      const demoLead = { id: 'd1', email: demo.leads[0].email.toUpperCase(), company: 'x' };
      const store = {
        leads: [demoLead, { id: 'mine', email: 'real@customer.com', company: demo.leads[0].company }, { id: 'noemail', email: null, company: 'x' }],
        contracts: [
          { id: 'c1', company: demo.contracts[0].company, lead_id: 'd1' },
          { id: 'c2', company: demo.contracts[0].company, lead_id: 'mine' },      // same name but linked to a real lead: keep
          { id: 'c3', company: 'My Real Client', lead_id: null },
        ],
        linkedin_posts: [
          { id: 'p1', topic: demo.posts[0].topic, caption: 'Demo caption: x' },
          { id: 'p2', topic: demo.posts[0].topic, caption: 'My real caption' },   // same topic, real caption: keep
        ],
      };
      const f = findDemoRows(demo, store);
      a.eq(f.leads.map((l) => l.id), ['d1']);
      a.eq(f.contracts.map((c) => c.id), ['c1']);
      a.eq(f.posts.map((p) => p.id), ['p1']);
    },
  },
];
