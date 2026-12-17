// Text formatting shared by several views.
import { esc } from './ui.js';
import { classLabel, OUTCOMES } from './constants.js';
import { fmtDate } from './dates.js';

export const FIELD_LABELS = {
  company: 'company', contact: 'contact', title: 'title', email: 'email', phone: 'phone', country: 'country',
  class: 'class', icp_fit: 'ICP fit', ticket_over_5k: 'ticket over $5k', priority: 'priority', last_touch: 'last touch',
  next_action: 'next action', next_action_date: 'next action date', notes: 'notes', founder_decision: 'founder decision',
  decision_by: 'decision by', decision_at: 'decision time',
  contract_id: 'contract ID', approved_to_send: 'approved to send', sent_date: 'sent date', offer_type: 'offer', unit_price: 'unit price',
  signed_date: 'signed date', lead_id: 'linked lead', post_date: 'date', post_time: 'time', needs_client_consent: 'needs client consent',
  checks_required: 'checks required', asset_url: 'asset link', published_url: 'published link',
};
export const fieldLabel = (f) => FIELD_LABELS[f] || String(f || '').replace(/_/g, ' ');

const clip = (s, n = 60) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));

function valueText(field, v) {
  if (v == null || v === '') return 'empty';
  if (field === 'class') return classLabel(v);
  if (/_date$/.test(field || '') && /^\d{4}-\d{2}-\d{2}$/.test(String(v))) return fmtDate(v);
  return `"${clip(v)}"`;
}

/** One-line plain-text description of an activity_log row (escape it before putting in HTML). */
export function describeActivity(a) {
  if (a.action === 'delete') return `deleted a ${String(a.entity_type).replace(/s$/, '').replace('_', ' ')}`;
  if (a.entity_type === 'comments') return `commented: "${clip(a.new_value || '', 80)}"`;
  if (a.entity_type === 'call_log') return `logged a call: ${OUTCOMES[a.new_value]?.label || a.new_value}`;
  if (a.action === 'insert') return `added ${a.entity_type === 'leads' ? 'lead' : a.entity_type.replace(/s$/, '')}${a.new_value ? ` "${clip(a.new_value, 50)}"` : ''}`;
  if (['last_touch', 'decision_at', 'decision_by', 'approved_by', 'approved_at'].includes(a.field)) return null; // bookkeeping, not interesting
  return `changed ${fieldLabel(a.field)} from ${valueText(a.field, a.old_value)} to ${valueText(a.field, a.new_value)}`;
}

/** Escape text and highlight @owner / @founder. */
export const withMentions = (text) => esc(text).replace(/@(owner|founder)\b/gi, '<span class="mention">@$1</span>');

export const phoneHref = (p) => (p ? `tel:${String(p).startsWith('+') ? p : '+' + p}` : '');
export const prettyPhone = (p) => (p ? (String(p).startsWith('+') ? p : '+' + p) : '');
