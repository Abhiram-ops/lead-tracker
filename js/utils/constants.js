// Shared lists. Keep in step with supabase/schema.sql.

export const CLASSES = [
  { code: '2a', label: 'Maybe replied' },
  { code: '2b', label: 'Maybe no text' },
  { code: '2c', label: 'Maybe auto-reply' },
  { code: '3a', label: 'Positive engaged' },
  { code: '3b', label: 'Positive no text' },
  { code: '3c', label: 'Positive referred' },
  { code: '3d', label: 'Positive auto-reply' },
  { code: '4',  label: 'Booked not held' },
  { code: '5a', label: 'Held open' },
  { code: '5b', label: 'Held cold/lost' },
  { code: '5c', label: 'Held not a fit' },
  { code: '8',  label: 'Not a fit' },
  { code: '9a', label: 'Do-not-contact' },
  { code: '9b', label: 'Bounced/not interested' },
  { code: '9c', label: 'Negative' },
];

export const classLabel = (code) => {
  const c = CLASSES.find((x) => x.code === code);
  return c ? `${c.code} ${c.label}` : '—';
};

// Never offered in the "Call next" queue.
export const NEVER_CALL = ['9a', '9b', '9c'];

export const ICP = ['A', 'B', 'Exclude'];
export const TICKET = ['Yes', 'No', 'Unknown'];
export const DECISIONS = ['Approve', 'Hold', 'Reject'];

// What each queue button does. days = new next-action date offset (null = leaves the queue).
// Edit here to change the follow-up rhythm.
export const OUTCOMES = {
  called:         { label: 'Called',         days: 3,    next: 'Follow up' },
  no_answer:      { label: 'No answer',      days: 1,    next: 'Call again' },
  voicemail:      { label: 'Voicemail',      days: 2,    next: 'Call again' },
  booked:         { label: 'Booked',         days: null, next: 'Hold meeting', setClass: '4' },
  not_interested: { label: 'Not interested', days: null, next: null,           setClass: '9b' },
};
export const SNOOZES = [1, 3, 7];

export const METRICS = [
  { key: 'dials',   label: 'Dials',              auto: true },
  { key: 'emails',  label: 'Follow-up emails' },
  { key: 'invites', label: 'LinkedIn invites' },
  { key: 'posts',   label: 'Posts published' },
  { key: 'chased',  label: 'Contracts chased' },
];

export const DEFAULT_TARGETS = { dials: 60, emails: 20, invites: 25, posts: 1, chased: 5 };
export const TIMEZONE = 'Asia/Kolkata';

// Classes where a lead is "live" enough that the founder's yes/hold/no is wanted.
// Drives the "Needs founder decision" filter (and later the Decisions inbox). Edit to taste.
export const NEEDS_DECISION_CLASSES = ['3a', '3b', '3c', '3d', '4', '5a'];
