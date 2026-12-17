// Contract helpers: IDs, status changes, filters. Pure, tested in tests/.
import { addDays, daysBetween } from './dates.js';
import { contractValue, OPEN_CONTRACT } from './founder.js';

export const CONTRACT_STATUSES = ['Promised', 'Sent', 'Viewed', 'Signed', 'Lost'];
export const OFFER_TYPES = [['per_lead', 'Per lead'], ['per_meeting', 'Per meeting']];
export const CONTRACT_ID_RE = /^LG[0-9]{6}[A-Z0-9]{7}[0-9]{3}$/;
export const offerLabel = (v) => OFFER_TYPES.find(([k]) => k === v)?.[1] || '';

const ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I so IDs are easy to read out loud

/**
 * Suggest the next free ID: LG + YYMMDD + 7 random letters/digits + 3-digit counter for that day.
 * `rand` is injectable for tests. The database still enforces uniqueness.
 */
export function suggestContractId(day, existingIds = [], rand = Math.random) {
  const stamp = day.slice(2).replace(/-/g, '');
  const used = new Set(existingIds);
  const todays = existingIds.filter((id) => CONTRACT_ID_RE.test(id) && id.slice(2, 8) === stamp)
    .map((id) => Number(id.slice(-3)));
  let n = (todays.length ? Math.max(...todays) : 0) + 1;
  for (;;) {
    const mid = Array.from({ length: 7 }, () => ALNUM[Math.floor(rand() * ALNUM.length)]).join('');
    const id = `LG${stamp}${mid}${String(n).padStart(3, '0')}`;
    if (!used.has(id)) return id;
    n++;
  }
}

/** Fields to change when the status changes. Sent fills in today's date if it is empty. */
export function statusPatch(contract, status, today) {
  const patch = { status };
  if (status === 'Sent' && !contract.sent_date) patch.sent_date = today;
  return patch;
}

export const needsApproval = (c) => c.status === 'Promised' && !c.approved_to_send;

export const CONTRACT_FILTERS = [
  { id: 'open', label: 'Open', test: (c) => OPEN_CONTRACT.includes(c.status) },
  { id: 'approval', label: 'Needs approval', test: needsApproval },
  { id: 'stuck', label: 'Waiting 7+ days', test: (c, today) => ['Sent', 'Viewed'].includes(c.status) && !!c.sent_date && daysBetween(c.sent_date, today) >= 7 },
  { id: 'Signed', label: 'Signed', test: (c) => c.status === 'Signed' },
  { id: 'Lost', label: 'Lost', test: (c) => c.status === 'Lost' },
  { id: 'all', label: 'All', test: () => true },
];

/** Filter by chip id and search text (company, ID, notes), newest first. */
export function filterContracts(contracts, { filter = 'all', q = '' }, today) {
  const f = CONTRACT_FILTERS.find((x) => x.id === filter) || CONTRACT_FILTERS[CONTRACT_FILTERS.length - 1];
  const needle = q.trim().toLowerCase();
  return contracts
    .filter((c) => f.test(c, today))
    .filter((c) => !needle || [c.company, c.contract_id, c.notes].some((v) => String(v || '').toLowerCase().includes(needle)))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

export const totals = (contracts) => ({
  count: contracts.length,
  value: contracts.reduce((s, c) => s + contractValue(c), 0),
});

/** Check a contract form. Returns { field: message } (empty = fine). */
export function validateContract(c) {
  const e = {};
  if (!CONTRACT_ID_RE.test(String(c.contract_id || ''))) e.contract_id = 'Looks like LG + date (6 digits) + 7 letters/digits + 3 digits, e.g. LG260105AB12CD3001';
  if (!String(c.company || '').trim()) e.company = 'Company is required';
  if (c.unit_price != null && c.unit_price !== '' && !(Number(c.unit_price) >= 0)) e.unit_price = 'Enter a price of 0 or more';
  if (c.volume != null && c.volume !== '' && !(Number.isInteger(Number(c.volume)) && Number(c.volume) >= 0)) e.volume = 'Enter a whole number';
  if (c.sent_date && !/^\d{4}-\d{2}-\d{2}$/.test(c.sent_date)) e.sent_date = 'Use a date';
  return e;
}

export { addDays };
