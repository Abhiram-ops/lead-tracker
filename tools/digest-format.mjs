// Turns the database's digest_summary() result into a chat message. Pure (no network), unit-tested.
// Counts and company names only. Names are cleaned so a hostile company name cannot ping a channel.

const money = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('en-US');
const pct = (a, b) => (Number(b) ? `${Math.round((Number(a) / Number(b)) * 100)}%` : '–');

/** Strip control characters and chat markup, cap the length. */
export function cleanName(s, max = 60) {
  const t = String(s ?? '').replace(/[\u0000-\u001f\u007f<>`*_~|@\\]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t || 'Unnamed';
}

const list = (names, total) => {
  const shown = names.map((n) => cleanName(n));
  const more = (total ?? names.length) - shown.length;
  return shown.join(', ') + (more > 0 ? ` and ${more} more` : '');
};

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** mode: 'daily' (short) or 'weekly' (adds revenue, funnel, week vs target). Returns plain text lines joined by \n. */
export function formatDigest(d, mode = 'daily') {
  const L = [];
  const waitingLeads = d.waiting_leads_total ?? (d.waiting_leads || []).length;
  const waitingContracts = (d.waiting_contracts || []).length;
  const waitingPosts = d.waiting_posts || 0;
  const totalWaiting = waitingLeads + waitingContracts + waitingPosts;

  L.push(mode === 'weekly' ? `Weekly update, week of ${d.week_start} (to ${d.day})` : `Daily update, ${d.day}`);
  L.push(totalWaiting
    ? `Waiting on the founder: ${totalWaiting} (${plural(waitingLeads, 'lead decision')}, ${plural(waitingContracts, 'contract approval')}, ${plural(waitingPosts, 'post')})`
    : 'Waiting on the founder: nothing');
  if ((d.waiting_leads || []).length) L.push(`  Leads: ${list(d.waiting_leads, waitingLeads)}`);
  if (waitingContracts) L.push(`  Contracts: ${list(d.waiting_contracts)}`);

  const stuck = d.stuck_contracts || [];
  L.push(stuck.length
    ? `Contracts waiting 7+ days: ${stuck.map((s) => `${cleanName(s.company)} (${s.days}d)`).join(', ')}`
    : 'Contracts waiting 7+ days: none');

  const posts = d.posts_today || [];
  L.push(posts.length
    ? `LinkedIn posts today: ${posts.map((p) => `${p.time} ${cleanName(p.account, 30)} [${cleanName(p.status, 30)}]`).join('; ')}`
    : 'LinkedIn posts today: none');

  L.push(`Revenue: ${money(d.signed_mtd)} signed this month of ${money(d.revenue_target)} (${pct(d.signed_mtd, d.revenue_target)}), open pipeline ${money(d.pipeline_value)}`);

  if (mode === 'weekly') {
    L.push('This week vs target:');
    for (const [k, label] of [['dials', 'Dials'], ['emails', 'Follow-up emails'], ['invites', 'LinkedIn invites'], ['posts', 'Posts published'], ['chased', 'Contracts chased']]) {
      const t = d.week_targets?.[k];
      if (t) L.push(`  ${label}: ${d.week?.[k] ?? 0} / ${t} (${pct(d.week?.[k] ?? 0, t)})`);
    }
    L.push(`Funnel: Leads ${d.leads_total} → Positive ${d.positive} → Booked ${d.booked} → Held ${d.held} → Signed ${d.signed}`);
  }
  return L.join('\n');
}

/** Which chat service a webhook URL belongs to (or null). */
export function detectKind(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  if (u.hostname === 'hooks.slack.com') return 'slack';
  if ((u.hostname === 'discord.com' || u.hostname === 'discordapp.com') && u.pathname.startsWith('/api/webhooks/')) return 'discord';
  if (u.hostname === 'api.telegram.org') return 'telegram';
  return null;
}

/** The request body for each service. Discord: no @-pings; Slack: escape &, <, >. */
export function buildPayload(kind, text, { chatId } = {}) {
  if (kind === 'slack') return { text: text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') };
  if (kind === 'discord') return { content: text.slice(0, 1900), allowed_mentions: { parse: [] } };
  if (kind === 'telegram') return { chat_id: chatId, text: text.slice(0, 3900), disable_web_page_preview: true };
  throw new Error(`Unknown webhook kind: ${kind}`);
}
