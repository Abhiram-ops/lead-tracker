// "Load demo data" / "Remove demo data" for a real project, so you can try the app before using real leads.
// Everything comes from data/demo.json: fake names, example.com emails, fictional phone numbers.
import { store, addRow, removeRowsNow, deleteLeadsWithUndo } from '../state.js';
import { todayIST, addDays } from './dates.js';
import { suggestContractId } from './contracts.js';

async function fetchDemo() {
  const res = await fetch('data/demo.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('Could not load data/demo.json');
  return res.json();
}

/** What would be created, without creating it. Pure given the demo file and today's date. */
export function planDemo(demo, today = todayIST()) {
  return {
    leads: demo.leads.map((d) => ({
      key: d.key,
      row: {
        company: d.company, contact: d.contact, title: d.title, country: d.country, class: d.class ?? null, email: d.email, phone: d.phone,
        icp_fit: d.icp_fit ?? null, ticket_over_5k: d.ticket_over_5k || 'Unknown', priority: d.priority || 2, next_action: d.next_action ?? null,
        next_action_date: d.next_in == null ? null : addDays(today, d.next_in),
      },
    })),
    contracts: (demo.contracts || []).map((c) => ({
      lead: c.lead,
      row: {
        company: c.company, status: c.status, sent_date: c.sent_ago != null ? addDays(today, -c.sent_ago) : null,
        offer_type: c.offer, unit_price: c.price, volume: c.volume,
      },
    })),
    posts: (demo.posts || []).map((p) => ({
      row: {
        post_date: addDays(today, p.day), post_time: p.time + ':00', account: p.account, topic: p.topic, status: p.status,
        checks_required: p.consent ? 'Confirm quote wording' : null, needs_client_consent: !!p.consent, caption: p.caption,
      },
    })),
  };
}

/** Which rows in the store are demo rows. Deliberately strict: exact demo emails / company names / captions only. */
export function findDemoRows(demo, s = store) {
  const emails = new Set(demo.leads.map((l) => l.email.toLowerCase()));
  const leads = s.leads.filter((l) => l.email && emails.has(l.email.toLowerCase()));
  const leadIds = new Set(leads.map((l) => l.id));
  const companies = new Set((demo.contracts || []).map((c) => c.company));
  const contracts = s.contracts.filter((c) => companies.has(c.company) && (!c.lead_id || leadIds.has(c.lead_id)));
  const topics = new Set((demo.posts || []).map((p) => p.topic));
  const posts = s.linkedin_posts.filter((p) => topics.has(p.topic) && String(p.caption || '').startsWith('Demo caption'));
  return { leads, contracts, posts };
}

/** Add the demo leads, contracts and posts. Skips anything already there. Returns counts. */
export async function loadDemoData(onProgress = () => {}) {
  const demo = await fetchDemo();
  const plan = planDemo(demo);
  const ids = {}, made = { leads: 0, contracts: 0, posts: 0 };
  let done = 0;
  const total = plan.leads.length + plan.contracts.length + plan.posts.length;
  for (const { key, row } of plan.leads) {
    const existing = store.leads.find((l) => (l.email || '').toLowerCase() === row.email.toLowerCase());
    if (existing) ids[key] = existing.id;
    else { ids[key] = (await addRow('leads', row)).id; made.leads++; }
    onProgress(++done, total);
  }
  for (const { lead, row } of plan.contracts) {
    if (!store.contracts.some((c) => c.company === row.company)) {
      const contract_id = suggestContractId(todayIST(), store.contracts.map((c) => c.contract_id));
      await addRow('contracts', { ...row, contract_id, lead_id: ids[lead] || null });
      made.contracts++;
    }
    onProgress(++done, total);
  }
  for (const { row } of plan.posts) {
    if (!store.linkedin_posts.some((p) => p.post_date === row.post_date && p.post_time === row.post_time && p.account === row.account)) {
      await addRow('linkedin_posts', row);
      made.posts++;
    }
    onProgress(++done, total);
  }
  return made;
}

/** Counts of what "Remove demo data" would delete. */
export async function countDemoRows() {
  const f = findDemoRows(await fetchDemo());
  return { leads: f.leads.length, contracts: f.contracts.length, posts: f.posts.length };
}

/** Delete the demo rows. Contracts and posts go at once; leads use the normal 8-second undo window. */
export async function removeDemoData() {
  const f = findDemoRows(await fetchDemo());
  await removeRowsNow('contracts', f.contracts.map((c) => c.id));
  await removeRowsNow('linkedin_posts', f.posts.map((p) => p.id));
  if (f.leads.length) deleteLeadsWithUndo(f.leads.map((l) => l.id));
  return { leads: f.leads.length, contracts: f.contracts.length, posts: f.posts.length };
}
