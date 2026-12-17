// CSV import: turn a file into a preview of what would change, merging by a key instead of duplicating.
// Pure (no DOM, no network). The preview dialog and the apply step live in views/importer.js.
import { rowsToObjects, parseCSV, unguardCell } from './csv.js';
import { CLASSES, ICP, TICKET } from './constants.js';
import { CONTRACT_ID_RE, CONTRACT_STATUSES, suggestContractId } from './contracts.js';
import { POST_ACCOUNTS, POST_STATUSES } from './linkedin.js';
import { todayIST } from './dates.js';

// ---- cell parsers: (text) -> value, or throw a short message ---------------------------------
const text = (s) => s;
const oneOf = (list, what) => (s) => {
  const hit = list.find((v) => v.toLowerCase() === s.toLowerCase());
  if (!hit) throw new Error(`must be one of: ${list.join(', ')}`);
  return hit;
};
// Dialling codes we are confident enough about to complete a number written without one.
const DIAL = {
  'united kingdom': '44', uk: '44', 'great britain': '44', england: '44', scotland: '44', wales: '44', 'northern ireland': '44',
  'united states': '1', usa: '1', us: '1', canada: '1', india: '91', 'united arab emirates': '971', uae: '971', singapore: '65',
};
/** "+44 (0)7917 451677" -> "+447917451677". Without a leading + or 00, the row's country (if we know it) supplies the code. */
export function normalizePhone(s, country = '') {
  let p = String(s).replace(/\(0\)/g, '').replace(/[\s().\-]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  if (!p.startsWith('+') && /^[0-9]+$/.test(p)) {
    const cc = DIAL[String(country).trim().toLowerCase()];
    const n = p.length;
    if (cc === '44') { if (p.startsWith('44') && n === 12) p = '+' + p; else if (p.startsWith('0') && n === 11) p = '+44' + p.slice(1); else if (n === 10 && /^[1237]/.test(p)) p = '+44' + p; }
    else if (cc === '1') { if (n === 10) p = '+1' + p; else if (n === 11 && p.startsWith('1')) p = '+' + p; }
    else if (cc === '91') { if (n === 10 && /^[6-9]/.test(p)) p = '+91' + p; else if (n === 12 && p.startsWith('91')) p = '+' + p; else if (n === 11 && p.startsWith('0')) p = '+91' + p.slice(1); }
    else if (cc === '971') { if (n === 12 && p.startsWith('971')) p = '+' + p; else if (n === 10 && p.startsWith('0')) p = '+971' + p.slice(1); }
    else if (cc === '65') { if (n === 8) p = '+65' + p; else if (n === 10 && p.startsWith('65')) p = '+' + p; }
  }
  if (!/^\+?[0-9]{7,15}$/.test(p)) throw new Error('must be 7-15 digits, country code first');
  return p;
}
const phone = (s, ctx = {}) => normalizePhone(s, ctx.country);
/** A cell may hold several numbers ("a; b"). The first usable one is kept, the rest are returned as extras. */
const splitPhones = (s) => s.split(/\s*(?:;|\||,|\n|\r)\s*|\s+\/\s+|\s+or\s+/i).map((x) => x.trim()).filter(Boolean);
const phones = (raw, ctx) => {
  const parts = splitPhones(raw);
  let value, firstError;
  const extras = [];
  for (const part of parts) {
    if (value === undefined) { try { value = phone(part, ctx); continue; } catch (e) { firstError = firstError || e; } }
    extras.push(part);
  }
  if (value === undefined) throw firstError || new Error('must be 7-15 digits, country code first');
  return { value, extras };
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
/** "A - Good fit", "B - Possible", "A", "Exclude" ... -> A / B / Exclude. */
const icp = (s) => {
  const m = /^\s*(?:(a|b)(?![a-z0-9])|(exclude))/i.exec(s);
  if (!m) throw new Error('must be A, B or Exclude (for example "A - Good fit")');
  return m[2] ? 'Exclude' : m[1].toUpperCase();
};
const date = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s + 'T00:00:00Z'))) throw new Error('use dates like 2026-03-18');
  return s;
};
/** A date or a full timestamp -> an ISO timestamp (a bare date means midnight UTC). */
const stamp = (s) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return date(s) + 'T00:00:00.000Z';
  if (!/^\d{4}-\d{2}-\d{2}T/.test(s) || Number.isNaN(Date.parse(s))) throw new Error('use dates like 2026-03-18');
  return new Date(Date.parse(s)).toISOString();
};
/** Contract status: the app's own words, or a sheet's "A. Agreement sent" (= Sent) and "B. Contract promised" (= Promised). */
const contractStatus = (s) => {
  const hit = CONTRACT_STATUSES.find((v) => v.toLowerCase() === s.toLowerCase());
  if (hit) return hit;
  if (/^a\s*[.):\-]/i.test(s)) return 'Sent';
  if (/^b\s*[.):\-]/i.test(s)) return 'Promised';
  throw new Error(`must be one of: ${CONTRACT_STATUSES.join(', ')} (or "A. ..." for Sent, "B. ..." for Promised)`);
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
      col('email', email), { ...col('phone', phone, 'phone', ['mobile', 'telephone']), many: phones }, col('country'),
      col('class', klass), col('icp_fit', icp, 'ICP fit', ['icp', 'ICP fit (A/B/Exclude)']),
      col('ticket_over_5k', oneOf(TICKET, 'ticket over $5k'), 'ticket over $5k', ['ticket']),
      col('priority', int(1, 3)), col('last_touch', stamp, 'last touch', ['last contacted']), col('next_action', text, 'next action'),
      col('next_action_date', date, 'next action date', ['next date']), col('notes', text, 'notes', ['note', 'comments']),
    ],
    // First one that finds a match wins. Case-insensitive. A row WITH an email is matched by email only:
    // colleagues often share a switchboard number, and that must not make them "the same person".
    keys: [
      { name: 'email', of: (r) => (r.email ? `e:${r.email.toLowerCase()}` : null) },
      { name: 'phone', of: (r) => (r.phone ? `p:${String(r.phone).replace(/^\+/, '')}` : null), when: (r) => !r.email },
      { name: 'company + contact', of: (r) => (r.company && r.contact ? `c:${r.company.toLowerCase()}|${r.contact.toLowerCase()}` : null), when: (r) => !r.email },
    ],
    canAdd: (v) => (v.company || v.email || v.contact ? null : 'needs at least a company, contact or email'),
    defaults: { company: '', ticket_over_5k: 'Unknown', priority: 2 },
  },
  contracts: {
    table: 'contracts', noun: 'contract', file: 'contracts',
    columns: [
      col('contract_id', (s) => { const v = s.toUpperCase(); if (!CONTRACT_ID_RE.test(v)) throw new Error('ID looks like LG260105AB12CD3001'); return v; }, 'contract id', ['id']),
      col('company'), col('status', contractStatus), col('sent_date', date, 'sent date'),
      col('offer_type', (s) => { const v = s.toLowerCase().replace(/\s+/g, '_'); if (!['per_lead', 'per_meeting'].includes(v)) throw new Error('offer type: per_lead or per_meeting'); return v; }, 'offer type', ['offer']),
      col('unit_price', money, 'unit price', ['price']), col('volume', int(0, 1e9)), col('notes', text, 'notes', ['check / note', 'note']),
    ],
    // Rows without a contract id are matched by company, so importing the same list twice never duplicates.
    keys: [
      { name: 'contract id', of: (r) => (r.contract_id ? `i:${r.contract_id.toUpperCase()}` : null) },
      { name: 'company', of: (r) => (r.company ? `n:${r.company.toLowerCase()}` : null), when: (r) => !r.contract_id },
    ],
    generateId: true, // a new contract without an id gets a fresh one
    canAdd: (v) => (!v.company ? 'a new contract needs a company name' : !v.status ? 'a new contract needs a status (Promised, Sent, Viewed, Signed or Lost)' : null),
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
const EQUIV = {
  email: (v) => String(v ?? '').toLowerCase(), phone: (v) => String(v ?? '').replace(/^\+/, ''),
  last_touch: (v) => String(v ?? '').slice(0, 10), // same day = same
};
// A lead that is still worth calling (the "Workable" classes 2a to 5a), or has no class yet.
const WORKABLE = ['2a', '2b', '2c', '3a', '3b', '3c', '3d', '4', '5a'];
const ICP_PRIORITY = { A: 1, B: 2, Exclude: 3 };
const same = (a, b) => (a ?? null) === (b ?? null) || String(a ?? '') === String(b ?? '') ||
  (typeof a === 'number' || typeof b === 'number' ? Number(a) === Number(b) : false);
const timeKey = (v) => (typeof v === 'string' && /^\d{2}:\d{2}:\d{2}/.test(v) ? v.slice(0, 5) : v);

/**
 * Build the preview. `existing` = current rows. Nothing is changed here.
 * Blank cells never erase data; only filled cells can change a field.
 * Returns { add, update, unchanged, errors, ignoredColumns, extraPhones, scheduled }.
 * opts (leads only, new leads only, never overriding what the file says):
 *   newLeadDue: 'today' gives workable new leads a next action date of today so they appear in Call next;
 *   priorityFromIcp: priority 1 / 2 / 3 from ICP fit A / B / Exclude.
 */
export function planImport(csvText, specKey, existing, opts = {}) {
  const spec = SPECS[specKey];
  const today = opts.today || todayIST();
  const { headers, records } = rowsToObjects(parseCSV(csvText, { keepBlank: true }));
  const { map, ignored } = mapHeaders(headers, spec);
  const result = { add: [], update: [], unchanged: 0, errors: [], ignoredColumns: ignored, rows: records.length, headers, extraPhones: 0, scheduled: 0 };
  if (!Object.keys(map).length) { result.errors.push({ row: 1, problems: ['No column headers I recognise. Export first to see the expected names.'] }); return result; }
  const countryHeader = Object.entries(map).find(([, c]) => c.key === 'country')?.[0];

  // index existing rows by every key; a file row then looks up only the keys that apply to it
  const index = spec.keys.map(() => new Map());
  for (const row of existing) spec.keys.forEach((k, i) => { const v = k.of(row); if (v && !index[i].has(v)) index[i].set(v, row); });
  const seenKeys = new Set();
  const usedIds = new Set(specKey === 'contracts' ? existing.map((c) => c.contract_id).filter(Boolean) : []);

  for (const rec of records) {
    const values = {}, problems = [], extras = [];
    const ctx = { country: countryHeader ? unguardCell(rec[countryHeader] ?? '').trim() : '' };
    for (const [h, c] of Object.entries(map)) {
      const raw = unguardCell(rec[h] ?? '').trim();
      if (raw === '') continue;
      try {
        if (c.many) { const r = c.many(raw, ctx); values[c.key] = r.value; extras.push(...r.extras); } else values[c.key] = c.parse(raw, ctx);
      } catch (e) { problems.push(`${c.label}: ${e.message}`); }
    }
    if (problems.length) { result.errors.push({ row: rec.__row, problems }); continue; }
    if (!Object.keys(values).length) continue; // an empty line

    const applies = spec.keys.map((k, i) => ({ k, i })).filter(({ k }) => !k.when || k.when(values));
    let match = null, matchedBy = null;
    for (const { k, i } of applies) { const v = k.of(values); if (!v) continue; const hit = index[i].get(v); if (hit) { match = hit; matchedBy = k.name; break; } }
    const ids = applies.map(({ k }) => k.of(values)).filter(Boolean);
    const dup = ids.find((i) => seenKeys.has(i));
    if (dup) { result.errors.push({ row: rec.__row, problems: ['appears twice in this file (same ' + applies.map(({ k }) => k.name).join(' / ') + ')'] }); continue; }
    ids.forEach((i) => seenKeys.add(i));

    if (match) {
      const changes = {};
      for (const [k, v] of Object.entries(values)) {
        if (k === 'last_touch' && match[k] && String(match[k]).slice(0, 10) >= String(v).slice(0, 10)) continue; // never move last touch backwards
        const eq = EQUIV[k];
        if (!(eq ? eq(match[k]) === eq(v) : same(timeKey(match[k]), timeKey(v)))) changes[k] = [match[k] ?? null, v];
      }
      if (Object.keys(changes).length) result.update.push({ row: rec.__row, id: match.id, label: match.company || match.contract_id || match.topic || spec.noun, matchedBy, changes });
      else result.unchanged++;
    } else {
      const why = spec.canAdd(values);
      if (why) { result.errors.push({ row: rec.__row, problems: [why] }); continue; }
      const add = { ...spec.defaults, ...values };
      if (extras.length) { add.notes = [values.notes, `Other phone: ${extras.join('; ')}`].filter(Boolean).join('\n'); result.extraPhones++; }
      if (spec.generateId && !add.contract_id) add.contract_id = suggestContractId(today, [...usedIds]);
      if (add.contract_id) usedIds.add(add.contract_id);
      if (specKey === 'leads') {
        if (opts.priorityFromIcp && values.priority == null && add.icp_fit) add.priority = ICP_PRIORITY[add.icp_fit];
        if (opts.newLeadDue === 'today' && !add.next_action_date && (!add.class || WORKABLE.includes(add.class))) { add.next_action_date = today; result.scheduled++; }
      }
      result.add.push({ row: rec.__row, label: values.company || add.contract_id || values.topic || values.email || spec.noun, values: add });
    }
  }
  return result;
}

/** Fields to export, in order. */
export const exportColumns = (specKey) => SPECS[specKey].columns;
