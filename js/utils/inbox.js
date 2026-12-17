// "Waiting on the founder": everything that needs a yes / hold / no. Pure, tested in tests/.
import { needsDecision } from './leadfilter.js';
import { daysBetween, dayOf } from './dates.js';

/**
 * Items waiting on the founder, oldest first.
 *  - leads in a live class with no decision yet
 *  - contracts still "Promised" and not approved to send
 *  - LinkedIn posts on Hold, or drafts that need client consent (from today on)
 * `reviews` and `activity` add "reviewed by" and "waiting since" detail.
 */
export function buildInbox({ leads, contracts, posts, reviews = [], activity = [], today }) {
  const reviewOf = (kind, id) => {
    const r = reviews.filter((x) => x.entity_type === kind && x.entity_id === String(id)).sort((a, b) => (a.at < b.at ? 1 : -1))[0];
    return r ? { by: r.reviewer, at: r.at } : null;
  };
  const sinceClass = (l) => activity
    .filter((a) => a.lead_id === l.id && a.field === 'class' && a.new_value === l.class)
    .sort((a, b) => (a.at < b.at ? 1 : -1))[0]?.at || l.created_at;
  const finish = (item) => ({ ...item, waitingDays: Math.max(0, daysBetween(dayOf(item.since), today)), reviewed: reviewOf(item.kind, item.id) });

  const items = [
    ...leads.filter(needsDecision).map((l) => finish({
      kind: 'lead', id: l.id, title: l.company || 'Unnamed', sub: [l.contact, l.title].filter(Boolean).join(' · '),
      class: l.class, since: sinceClass(l) })),
    ...contracts.filter((c) => c.status === 'Promised' && !c.approved_to_send).map((c) => finish({
      kind: 'contract', id: c.id, title: c.company || c.contract_id, sub: c.contract_id, since: c.created_at })),
    ...posts.filter((p) => p.post_date >= today && ((p.status === 'Hold for verification') || (p.needs_client_consent && p.status === 'Draft')))
      .map((p) => finish({
        kind: 'post', id: p.id, title: p.topic || 'LinkedIn post', sub: `${p.account} · ${p.post_date} ${String(p.post_time).slice(0, 5)}`,
        status: p.status, consent: !!p.needs_client_consent, since: p.updated_at || p.created_at })),
  ];
  return items.sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : 0));
}

export const inboxCounts = (items) => ({
  total: items.length,
  lead: items.filter((i) => i.kind === 'lead').length,
  contract: items.filter((i) => i.kind === 'contract').length,
  post: items.filter((i) => i.kind === 'post').length,
});
