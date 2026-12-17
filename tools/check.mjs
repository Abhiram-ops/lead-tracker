// Checks that js/config.js points at a working, correctly locked-down Supabase project.
//   node tools/check.mjs
// Uses only the PUBLIC anon key from js/config.js. Prints no secrets.
import { config } from '../js/config.js';

const url = (config.supabaseUrl || '').replace(/\/$/, '');
const key = config.supabaseAnonKey || '';
const ok = (m) => console.log('  OK   ' + m);
const bad = (m) => { console.log('  FAIL ' + m); failed++; };
let failed = 0;

if (!url || !key) { console.log('js/config.js is empty: the app runs in demo mode. Fill in supabaseUrl and supabaseAnonKey first.'); process.exit(1); }
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)) bad('supabaseUrl should look like https://abcdxyz.supabase.co');
try {
  const payload = JSON.parse(Buffer.from(key.split('.')[1] || '', 'base64url').toString() || '{}');
  if (/^sb_secret_/.test(key)) { console.log('STOP: that is a SECRET key. It must never be in this repo. Use the publishable key.'); process.exit(2); }
  if (payload.role === 'service_role') { console.log('STOP: that is the service_role key. It must never be in this repo. Use the anon public key.'); process.exit(2); }
  if (payload.role === 'anon') ok('key is the anon (public) key');
} catch { /* newer key formats are not JWTs; that is fine */ }

const isJwt = key.startsWith('eyJ');   // legacy anon keys are JWTs; new publishable keys (sb_publishable_...) are not
const call = (path, opts = {}) => fetch(url + path, { ...opts, headers: { apikey: key, ...(isJwt ? { authorization: `Bearer ${key}` } : {}), 'content-type': 'application/json', ...(opts.headers || {}) } });

try {
  const ping = await call('/rest/v1/rpc/ping', { method: 'POST', body: '{}' });
  ping.ok ? ok('project reachable, ping() works (schema.sql has been run)') : bad(`ping() answered HTTP ${ping.status}: run supabase/schema.sql in the SQL editor`);

  const leads = await call('/rest/v1/leads?select=id&limit=1');
  const body = await leads.text();
  if (leads.status === 401 || leads.status === 403) ok('visitors with only the public key CANNOT read leads (locked down)');
  else if (leads.ok && body.trim() === '[]') ok('leads table is not readable by visitors (empty result)');
  else if (leads.ok) bad('visitors CAN read leads! Row Level Security is not on. Re-run supabase/schema.sql.');
  else bad(`unexpected answer reading leads: HTTP ${leads.status}`);

  const dig = await call('/rest/v1/rpc/digest_summary', { method: 'POST', body: JSON.stringify({ p_token: 'not-the-real-token-0000' }) });
  if (dig.status === 404) console.log('  --   migration 003 not applied yet (only needed for the usage card and chat digest)');
  else if (dig.status === 401 || dig.status === 403) ok('migration 003 applied, and the digest refuses a wrong token');
  else bad(`digest_summary answered HTTP ${dig.status} to a wrong token (expected a refusal)`);

  const snap = await call('/rest/v1/rpc/take_snapshot', { method: 'POST', body: '{}' });
  if (snap.status === 404) console.log('  --   migration 002 not applied yet (daily snapshots and Founder trends)');
  else if (snap.status === 401 || snap.status === 403) ok('migration 002 applied, and visitors cannot run take_snapshot');
  else bad(`take_snapshot answered HTTP ${snap.status} (expected a refusal)`);
} catch (e) {
  bad('could not reach the project: ' + e.message);
}
console.log(failed ? `\n${failed} problem(s) found.` : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
