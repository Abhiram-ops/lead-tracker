// Call outcome buttons, shared by the Today queue and the "c" quick-log dialog.
import { OUTCOMES, SNOOZES } from '../utils/constants.js';
import { esc, dialog, toast, $ } from '../utils/ui.js';
import { fmtDate } from '../utils/dates.js';
import { logCall, canEdit } from '../state.js';

export function outcomeButtons(leadId) {
  return `<div class="btns" role="group" aria-label="Log call outcome">
    ${Object.entries(OUTCOMES).map(([k, o]) =>
      `<button class="btn btn-sm" data-lead="${esc(leadId)}" data-outcome="${k}">${esc(o.label)}</button>`).join('')}
    <span class="sep" aria-hidden="true"></span>
    ${SNOOZES.map((d) =>
      `<button class="btn btn-sm btn-ghost" data-lead="${esc(leadId)}" data-outcome="snooze" data-snooze="${d}">Snooze +${d}d</button>`).join('')}
  </div>`;
}

/** Apply the button that was clicked to its lead. Resolves true if it worked. */
export async function runOutcome(lead, btn) {
  if (!canEdit('call_log')) return false;
  const outcome = btn.dataset.outcome;
  const snooze = btn.dataset.snooze ? Number(btn.dataset.snooze) : undefined;
  btn.disabled = true;
  try {
    const patch = await logCall(lead, outcome, snooze);
    const label = outcome === 'snooze' ? `Snoozed ${snooze}d` : OUTCOMES[outcome].label;
    const next = patch.next_action_date ? ` · next ${fmtDate(patch.next_action_date)}` : '';
    toast(`${label}: ${lead.company || 'lead'}${next}`);
    return true;
  } catch {
    btn.disabled = false; // the error toast was already shown
    return false;
  }
}

export function openCallDialog(lead) {
  const d = dialog({
    title: `Log a call: ${lead.company || 'lead'}`,
    body: `<p class="muted">${esc([lead.contact, lead.title].filter(Boolean).join(' · ') || 'No contact details')}</p>
           ${outcomeButtons(lead.id)}`,
  });
  d.el.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-outcome]');
    if (b && (await runOutcome(lead, b))) d.close();
  });
  $('button[data-outcome]', d.el)?.focus();
}
