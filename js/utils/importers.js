// CSV import: turn a file into a preview of what would change, merging by a key instead of duplicating.
// Pure (no DOM, no network). The preview dialog and the apply step live in views/importer.js.
import { rowsToObjects, parseCSV, unguardCell } from './csv.js';
import { CLASSES, ICP, TICKET } from './constants.js';
import { CONTRACT_ID_RE, CONTRACT_STATUSES } from './contracts.js';
import { POST_ACCOUNTS, POST_STATUSES } from './linkedin.js';

// ---- cell parsers: (text) -> value, or throw a short message ---------------------------------
const text = (s) => s;
const oneOf = (list, what) => (s) => {
  const hit = list.find((v) => v.toLowerCase() === s.toLowerCase());
  if (!hit) throw new Error(`must be one of: ${list.join(', ')}`);
  return hit;
};
const phone = (s) => {
  let p = s.replace(/[\s().\-]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  if (!/^\+?[0-9]{7,15}$/.test(p)) throw new Error('must be 7-15 digits, country code first');
  return p;
};
const email = (s) => {
  s = s.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new Error('not a valid email');
  return s;
};
const klass = (s) => {
  const code = s.trim().split(/\s+/)[0].toLowerCase();
  if (!CLASSES.some((c) => c.code === code)) throw new Error(`must be one of ${CLASSES.map((c) => c.code).join(', ')}`);
  return code;
};
const date = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s + 'T00:00:00Z'))) throw new Error('use dates like 2026-03-18');
  return s;
};
const time = (s) => {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (!m || +m[1] > 23 || +m[2] > 59) throw new Error('use a time like 09:30');
  return `${m[1].padStart(2, '0')}:${m[2]}:00`;
};
const int = (lo, hi) => (s) => {
  const n = Number(s);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`must be a whole number ${lo}-${hi}`);
  return n;
};
const money = (s) => {
  const n = Number(s.replace(/[$,£\s]/g, ''));
  if (!Number.isFinite(n) || n < 0) throw new Error('must be a number, 0 or more');
  return n;
};
const bool = (s) => {
  if (/^(yes|true|1|y)$/i.test(s)) return true;
  if (/^(no|false|0|n)$/i.test(s)) return false;
  throw new Error('use yes or no');
};
const url = (s) => {
  if (!/^https?:\/\/\S+$/i.test(s)) throw new Error('must start with http:// or https://');
  return s;
};

const col = (key, parse = text, label = key.replace(/_/g, ' '), aliases = []) => ({ key, parse, label, aliases });

export const SPECS = {
  leads: {
    table: 'leads', noun: 'lead', file: 'leads',
    columns: [
      col('company'), col('contact', text, 'contact', ['name', 'contact name']), col('title', text, 'title', ['job title']),
      col('email', email), col('phone', phone, 'phone', ['mobile', 'telephone']), col('country'),
      col('class', klass), col('icp_fit', oneOf(ICP, 'ICP fit'), 'ICP fit', ['icp']),
      col('ticket_over_5k', oneOf(TICKET, 'ticket over $5k'), 'ticket over $5k', ['ticket']),
      col('priority', int(1, 3)), col('next_action', text, 'next action'),
      col('next_action_date', date, 'next action date', ['next date']), col('notes'),
    ],
    // First one that finds a match wins. Case-insensitive.
    keys: [
      { name: 'email', of: (r) => (r.email ? `e:${r.email.toLowerCase()}` : null) },
      { name: 'phone', of: (r) => (r.phone ? `p:${String(r.phone).replace(/^\+/, '')}` : null) },
      { name: 'company + contact', of: (r) => (r.company && r.contact ? `c:${r.company.toLowerCase()}|${r.contact.toLowerCase()}` : null) },
    ],
    canAdd: (v) => (v.company || v.email || v.contact ? null : 'needs at least a company, contact or email'),
    defaults: { company: '', ticket_over_5k: 'Unknown', priority: 2 },
  },
  contracts: {
    table: 'contracts', noun: 'contract', file: 'contracts',
    columns: [
      col('contract_id', (s) => { const v = s.toUpperCase(); if (!CONTRACT_ID_RE.test(v)) throw new Error('ID looks like LG260105AB12CD3001'); return v; }, 'contract id', ['id']),
      col('company'), col('status', oneOf(CONTRACT_STATUSES, 'status')), col('sent_date', date, 'sent date'),
      col('offer_type', (s) => { const v = s.toLowerCase().replace(/\s+/g, '_'); if (!['per_lead', 'per_meeting'].includes(v)) throw new Error('offer type: per_lead or per_meeting'); return v; }, 'offer type', ['offer']),
      col('unit_price', money, 'unit price', ['price']), col('volume', int(0, 1e9)), col('notes'),
    ],
    keys: [{ name: 'contract id', of: (r) => (r.contract_id ? `i:${r.contract_id.toUpperCase()}` : null) }],
    canAdd: (v) => (v.contract_id ? null : 'a new contract needs a contract id'),
    defaults: { company: '', status: 'Promised', approved_to_send: false },
  },
  linkedin_posts: {
    table: 'linkedin_posts', noun: 'post', file: 'linkedin-posts',
    columns: [
      col('post_date', date, 'date', ['post date']), col('post_time', time, 'time', ['post time']),
      col('account', oneOf(POST_ACCOUNTS, 'account')), col('topic'), col('status', oneOf(POST_STATUSES, 'status')),
      col('checks_required', text, 'checks required', ['checks']),
      col('needs_client_consent', bool, 'needs client consent', ['consent']),
      col('caption'), col('asset_url', url, 'asset url', ['asset']), col('published_url', url, 'published url'),
    ],
    keys: [{ name: 'date + time + account', of: (r) => (r.post_date && r.account ? `d:${r.post_date}|${String(r.post_time || '09:00:00').slice(0, 5)}|${r.account}` : null) }],
    canAdd: (v) => (v.post_date && v.account ? null : 'a new post needs a date and an account'),
    defaults: { status: 'Draft', needs_client_consent: false, post_time: '09:00:00' },
  },
};

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

/** Map the file's headers to spec columns. Returns { map: header -> column, ignored: [header] }. */
export function mapHeaders(headers, spec) {
  const byName = new Map();
  for (const c of spec.columns) for (const n of [c.key, c.label, ...c.aliases]) byName.set(norm(n), c);
  const map = {}, ignored = [], seen = new Set();
  for (const h of headers) {
    const c = byName.get(norm(h));
    if (c && !seen.has(c.key)) { map[h] = c; seen.add(c.key); } else if (h) ignored.push(h);
  }
  return { map, ignored };
}

// Per-field notion of "no real change": email ignores case, phone ignores a leading +.
const EQUIV = { email: (v) => String(v ?? '').toLowerCase(), phone: (v) => String(v ?? '').replace(/^\+/, '') };
const same = (a, b) => (a ?? null) === (b ?? null) || String(a ?? '') === String(b ?? '') ||
  (typeof a === 'number' || typeof b === 'number' ? Number(a) === Number(b) : false);
const timeKey = (v) => (typeof v === 'string' && /^\d{2}:\d{2}:\d{2}/.test(v) ? v.slice(0, 5) : v);

/**
 * Build the preview. `existing` = current rows. Nothing is changed here.
 * Blank cells never erase data; only filled cells can change a field.
 * Returns { add, update, unchanged, errors, ignoredColumns, matchedBy, unknownRows }.
 */
export function planImport(csvText, specKey, existing) {
  const spec = SPECS[specKey];
  const { headers, records } = rowsToObjects(parseCSV(csvText, { keepBlank: true }));
  const { map, ignored } = mapHeaders(headers, spec);
  const result = { add: [], update: [], unchanged: 0, errors: [], ignoredColumns: ignored, rows: records.length, headers };
  if (!Object.keys(map).length) { result.errors.push({ row: 1, problems: ['No column headers I recognise. Export first to see the expected names.'] }); return result; }

  // index existing rows by each key
  const index = spec.keys.map(() => new Map());
  for (const row of existing) spec.keys.forEach((k, i) => { const v = k.of(row); if (v && !index[i].has(v)) index[i].set(v, row); });
  const seenKeys = new Set();

  for (const rec of records) {
    const values = {}, problems = [];
    for (const [h, c] of Object.entries(map)) {
      const raw = unguardCell(rec[h] ?? '').trim();
      if (raw === '') continue;
      try { values[c.key] = c.parse(raw); } catch (e) { problems.push(`${c.label}: ${e.message}`); }
    }
    if (problems.length) { result.errors.push({ row: rec.__row, problems }); continue; }
    if (!Object.keys(values).length) continue; // an empty line

    let match = null, matchedBy = null;
    spec.keys.some((k, i) => { const v = k.of(values); if (!v) return false; const hit = index[i].get(v); if (hit) { match = hit; matchedBy = k.name; } return !!hit; });
    const ids = spec.keys.map((k) => k.of(values)).filter(Boolean);
    const dup = ids.find((i) => seenKeys.has(i));
    if (dup) { result.errors.push({ row: rec.__row, problems: ['appears twice in this file (same ' + spec.keys.map((k) => k.name).join(' / ') + ')'] }); continue; }
    ids.forEach((i) => seenKeys.add(i));

    if (match) {
      const changes = {};
      for (const [k, v] of Object.entries(values)) {
        const eq = EQUIV[k];
        if (!(eq ? eq(match[k]) === eq(v) : same(timeKey(match[k]), timeKey(v)))) changes[k] = [match[k] ?? null, v];
      }
      if (Object.keys(changes).length) result.update.push({ row: rec.__row, id: match.id, label: match.company || match.contract_id || match.topic || spec.noun, matchedBy, changes });
      else result.unchanged++;
    } else {
      const why = spec.canAdd(values);
      if (why) { result.errors.push({ row: rec.__row, problems: [why] }); continue; }
      result.add.push({ row: rec.__row, label: values.company || values.contract_id || values.topic || values.email || spec.noun, values: { ...spec.defaults, ...values } });
    }
  }
  return result;
}

/** Fields to export, in order. */
export const exportColumns = (specKey) => SPECS[specKey].columns;
