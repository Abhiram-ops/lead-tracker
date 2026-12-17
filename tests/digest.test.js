// The chat digest text and webhook payloads. Counts and company names only; hostile names are neutralised.
import { formatDigest, cleanName, detectKind, buildPayload } from '../tools/digest-format.mjs';

const D = {
  day: '2026-03-18', week_start: '2026-03-16',
  week: { dials: 120, emails: 40 }, week_targets: { dials: 300, emails: 100, invites: 125, posts: 5, chased: 25 },
  revenue_target: 40000, signed_mtd: 13500, pipeline_value: 17500,
  leads_total: 24, positive: 11, booked: 4, held: 3, signed: 2,
  waiting_leads: ['Acme Ltd', 'Beta Corp'], waiting_leads_total: 12, waiting_contracts: ['Gamma Inc'], waiting_posts: 1,
  stuck_contracts: [{ company: 'Slowco', days: 16 }],
  posts_today: [{ time: '10:00', account: 'Company page', status: 'Ready' }],
};

export const tests = [
  {
    name: 'digest daily: waiting counts with names, stuck contracts, posts today, revenue',
    run(a) {
      const t = formatDigest(D, 'daily');
      a.ok(t.startsWith('Daily update, 2026-03-18'), t);
      a.ok(t.includes('Waiting on the founder: 14 (12 lead decisions, 1 contract approval, 1 post)'), t);
      a.ok(t.includes('Leads: Acme Ltd, Beta Corp and 10 more'), t);
      a.ok(t.includes('Contracts: Gamma Inc'));
      a.ok(t.includes('Slowco (16d)'));
      a.ok(t.includes('10:00 Company page [Ready]'));
      a.ok(t.includes('$13,500 signed this month of $40,000 (34%), open pipeline $17,500'));
      a.ok(!t.includes('This week vs target'), 'daily stays short');
    },
  },
  {
    name: 'digest weekly: adds week vs target and the funnel',
    run(a) {
      const t = formatDigest(D, 'weekly');
      a.ok(t.startsWith('Weekly update, week of 2026-03-16 (to 2026-03-18)'));
      a.ok(t.includes('Dials: 120 / 300 (40%)'));
      a.ok(t.includes('Follow-up emails: 40 / 100 (40%)'));
      a.ok(t.includes('Funnel: Leads 24 → Positive 11 → Booked 4 → Held 3 → Signed 2'));
    },
  },
  {
    name: 'digest: empty data reads sensibly and never divides by zero',
    run(a) {
      const t = formatDigest({ day: '2026-03-18', week_start: '2026-03-16', revenue_target: 0, signed_mtd: 0, pipeline_value: 0 }, 'weekly');
      a.ok(t.includes('Waiting on the founder: nothing'));
      a.ok(t.includes('Contracts waiting 7+ days: none'));
      a.ok(t.includes('LinkedIn posts today: none'));
      a.ok(t.includes('(–)'));
    },
  },
  {
    name: 'digest: company names are cleaned (no markup, mentions, control characters; capped)',
    run(a) {
      a.eq(cleanName('<!channel> *Evil* @everyone `x`'), '!channel Evil everyone x');
      a.eq(cleanName('a\u0000b\nc'), 'a b c');
      a.eq(cleanName(''), 'Unnamed');
      a.ok(cleanName('x'.repeat(100)).length === 60);
      const t = formatDigest({ ...D, waiting_leads: ['@everyone <!here>'] });
      a.ok(!/@|<|>/.test(t.split('\n').find((l) => l.includes('Leads:'))), t);
    },
  },
  {
    name: 'digest: no emails, phones or contact fields can appear even if the data had them',
    run(a) {
      const t = formatDigest({ ...D, waiting_leads: ['Acme'], email: 'secret@x.com', phone: '447700900123', contact: 'Jo' });
      a.ok(!/secret@|447700900123|Jo\b/.test(t));
    },
  },
  {
    name: 'webhook: only https Slack, Discord and Telegram URLs are accepted',
    run(a) {
      a.eq(detectKind('https://hooks.slack.com/services/T000/B000/XXXX'), 'slack');
      a.eq(detectKind('https://discord.com/api/webhooks/123/abc'), 'discord');
      a.eq(detectKind('https://api.telegram.org/bot123:ABC/sendMessage'), 'telegram');
      a.eq(detectKind('http://hooks.slack.com/services/x'), null);
      a.eq(detectKind('https://evil.example.com/hooks.slack.com'), null);
      a.eq(detectKind('https://discord.com/other'), null);
      a.eq(detectKind('not a url'), null);
    },
  },
  {
    name: 'webhook payloads: Discord blocks @-pings and respects the length limit; Slack is escaped; Telegram needs a chat id',
    run(a) {
      a.eq(buildPayload('discord', 'hi').allowed_mentions, { parse: [] });
      a.eq(buildPayload('discord', 'x'.repeat(5000)).content.length, 1900);
      a.eq(buildPayload('slack', 'a & b <c>').text, 'a &amp; b &lt;c&gt;');
      a.eq(buildPayload('telegram', 'hi', { chatId: '42' }), { chat_id: '42', text: 'hi', disable_web_page_preview: true });
      let threw = false; try { buildPayload('nope', 'x'); } catch { threw = true; }
      a.ok(threw);
    },
  },
];
