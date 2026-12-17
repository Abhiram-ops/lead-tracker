// Run by .github/workflows/digest.yml. Reads the summary from Supabase and posts it to your chat webhook.
// Everything secret comes from environment variables (GitHub secrets). Nothing is printed except status.
import { formatDigest, detectKind, buildPayload } from './digest-format.mjs';

const { SUPABASE_URL, SUPABASE_ANON_KEY, DIGEST_TOKEN, DIGEST_WEBHOOK_URL, TELEGRAM_CHAT_ID, DIGEST_MODE = 'daily' } = process.env;

if (!DIGEST_WEBHOOK_URL) { console.log('No DIGEST_WEBHOOK_URL secret set: the digest is switched off. Nothing to do.'); process.exit(0); }
for (const [k, v] of Object.entries({ SUPABASE_URL, SUPABASE_ANON_KEY, DIGEST_TOKEN })) {
  if (!v) { console.error(`Missing ${k}. Add it under Settings > Secrets and variables > Actions.`); process.exit(1); }
}
if (!['daily', 'weekly'].includes(DIGEST_MODE)) { console.error('DIGEST_MODE must be daily or weekly.'); process.exit(1); }

const kind = detectKind(DIGEST_WEBHOOK_URL);
if (!kind) { console.error('DIGEST_WEBHOOK_URL must be an https Slack, Discord or Telegram webhook URL.'); process.exit(1); }
if (kind === 'telegram' && !TELEGRAM_CHAT_ID) { console.error('Telegram needs the TELEGRAM_CHAT_ID secret too.'); process.exit(1); }

const res = await fetch(`${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/rpc/digest_summary`, {
  method: 'POST',
  headers: { apikey: SUPABASE_ANON_KEY, ...(SUPABASE_ANON_KEY.startsWith('eyJ') ? { authorization: `Bearer ${SUPABASE_ANON_KEY}` } : {}), 'content-type': 'application/json' },
  body: JSON.stringify({ p_token: DIGEST_TOKEN }),
});
if (!res.ok) {
  console.error(`Could not read the summary (HTTP ${res.status}). Check DIGEST_TOKEN matches what you stored, and that migration 003 was run.`);
  process.exit(1);
}
const text = formatDigest(await res.json(), DIGEST_MODE);

const post = await fetch(DIGEST_WEBHOOK_URL, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(buildPayload(kind, text, { chatId: TELEGRAM_CHAT_ID })),
});
if (!post.ok) { console.error(`The chat service refused the message (HTTP ${post.status}).`); process.exit(1); }
console.log(`Sent the ${DIGEST_MODE} digest to ${kind}.`);
