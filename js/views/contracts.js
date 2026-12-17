// Contracts: every promised, sent and signed contract. The founder approves contracts before they are sent.
import { store, canEdit, isFounder, nameOf, leadById, patchRow } from '../state.js';
import { esc } from '../utils/ui.js';
import { todayIST, fmtDate, daysBetween, timeAgo } from '../utils/dates.js';
import { contractValue } from '../utils/founder.js';
import {
  CONTRACT_STATUSES, OFFER_TYPES, offerLabel, suggestContractId, statusPatch, needsApproval,
  CONTRACT_FILTERS, filterContracts, totals, validateContract,
} from '../utils/contracts.js';
import { createRecordView } from './records.js';

const money = (n) => '$' + Math.round(n).toLocaleString('en-US');
const STATUS_PILL = { Promised: 'warn', Sent: 'accent', Viewed: 'accent', Signed: 'ok', Lost: '' };

const approvalHtml = (c) => {
  const founderCan = isFounder() && canEdit('contracts', 'approved_to_send');
  const state = c.approved_to_send
    ? `<span class="pill ok">Approved to send</span> <span class="small muted">by ${esc(nameOf(c.approved_by))} · ${esc(timeAgo(c.approved_at))}</span>`
    : `<span class="pill ${c.status === 'Promised' ? 'warn' : ''}">Not approved yet</span>`;
  return `<section class="card" style="box-shadow:none"><div class="card-head"><h3>Founder approval</h3></div>
    <div>${state}</div>
    ${founderCan ? `<div class="btns" style="margin-top:8px">${c.approved_to_send
      ? '<button class="btn btn-sm" data-act="unapprove">Withdraw approval</button>'
      : '<button class="btn btn-sm btn-primary" data-act="approve">Approve to send</button>'}</div>` : ''}
    ${c.lead_id && leadById(c.lead_id) ? `<p class="small" style="margin:8px 0 0"><a href="#/leads/${esc(c.lead_id)}">Open lead: ${esc(leadById(c.lead_id).company)} →</a></p>` : ''}
  </section>`;
};

const view = createRecordView({
  route: 'contracts', table: 'contracts', entity: 'contract', noun: 'contract', title: 'Contracts',
  importKey: 'contracts', defaultFilter: 'open', filters: CONTRACT_FILTERS,
  searchHint: 'Company, contract ID, notes…',
  chipCount: (all, chip, today) => all.filter((c) => chip.test(c, today)).length,
  filter: filterContracts,
  titleOf: (c) => c.company || c.contract_id || 'Contract',
  summary: (rows) => { const t = totals(rows); return `${t.count} contract${t.count === 1 ? '' : 's'} · ${money(t.value)} total value`; },
  columns: [
    { label: 'Company', cell: (c) => `<strong>${esc(c.company || '—')}</strong><div class="small muted mono">${esc(c.contract_id)}</div>` },
    { label: 'Status', cell: (c) => `<span class="pill ${STATUS_PILL[c.status] || ''}">${esc(c.status)}</span>` },
    { label: 'Sent', cell: (c) => {
      if (!c.sent_date) return '<span class="muted">—</span>';
      const w = ['Sent', 'Viewed'].includes(c.status) ? daysBetween(c.sent_date, todayIST()) : null;
      return `${esc(fmtDate(c.sent_date))}${w != null && w >= 7 ? ` <span class="pill ${w >= 14 ? 'danger' : 'warn'}">${w}d</span>` : ''}`;
    } },
    { label: 'Offer', cell: (c) => esc(offerLabel(c.offer_type) || '—') },
    { label: 'Value', cell: (c) => `<span class="mono">${c.unit_price != null && c.volume != null ? `${esc(c.unit_price)} × ${esc(c.volume)} = ${money(contractValue(c))}` : '—'}</span>` },
    { label: 'Approval', cell: (c) => (c.approved_to_send ? '<span class="pill ok">Approved</span>' : needsApproval(c) ? '<span class="pill warn">Needs approval</span>' : '<span class="muted">—</span>') },
  ],
  newRow: () => ({ contract_id: suggestContractId(todayIST(), store.contracts.map((c) => c.contract_id)), status: 'Promised' }),
  fields: () => [
    ['contract_id', 'Contract ID', { full: true, hint: 'LG + date + 7 letters/digits + 3 digits. A free one is suggested for you.' }],
    ['company', 'Company', { full: true }],
    ['lead_id', 'Linked lead', { full: true, options: [['', '— none —'], ...[...store.leads].sort((a, b) => (a.company || '').localeCompare(b.company || '')).map((l) => [l.id, l.company || 'Unnamed'])] }],
    ['status', 'Status', { options: CONTRACT_STATUSES.map((s) => [s, s]) }],
    ['sent_date', 'Sent date', { type: 'date' }],
    ['offer_type', 'Offer', { options: [['', '— not set —'], ...OFFER_TYPES] }],
    ['unit_price', 'Unit price ($)', { type: 'number', step: '0.01' }],
    ['volume', 'Volume', { type: 'number', step: '1' }],
    ['notes', 'Notes', { full: true, area: true }],
  ],
  normalize(k, raw) {
    const v = typeof raw === 'string' ? raw.trim() : raw;
    if (k === 'contract_id') return { value: v.toUpperCase() };
    if (k === 'company') return v ? { value: v } : { error: 'Company is required' };
    if (k === 'unit_price') return v === '' ? { value: null } : Number(v) >= 0 ? { value: Number(v) } : { error: 'Enter a price of 0 or more' };
    if (k === 'volume') return v === '' ? { value: null } : Number.isInteger(Number(v)) && Number(v) >= 0 ? { value: Number(v) } : { error: 'Enter a whole number' };
    return { value: v === '' ? null : v };
  },
  validate: (c) => validateContract({ ...c, company: c.company }),
  // Changing the status can fill the sent date; picking a lead fills an empty company name.
  patchFor(k, value, row) {
    if (k === 'status') return statusPatch(row, value, todayIST());
    if (k === 'lead_id' && value && !row.company) return { lead_id: value, company: leadById(value)?.company || '' };
    return { [k]: value };
  },
  warn: (k, value, row) => (k === 'status' && value === 'Sent' && !row.approved_to_send ? ['Heads up: the founder has not approved this contract to send yet.'] : []),
  extra: approvalHtml,
  actions: {
    approve: (c) => patchRow('contracts', c.id, { approved_to_send: true }),
    unapprove: (c) => patchRow('contracts', c.id, { approved_to_send: false }),
  },
});

export const { mount, params, unmount, focusSearch, newRecord, openId } = view;
