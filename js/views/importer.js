// CSV export, and the import dialog: pick a file, see exactly what would change, then apply.
// Nothing is written until you press Apply. Blank cells never erase data.
import { store, addRows, patchRow, isOwner } from '../state.js';
import { esc, $, dialog, toast } from '../utils/ui.js';
import { toCSV, downloadText } from '../utils/csv.js';
import { SPECS, planImport, exportColumns } from '../utils/importers.js';
import { todayIST } from '../utils/dates.js';
import { fieldLabel } from '../utils/format.js';
import { openWorkbook, sheetToCsv } from '../utils/xlsx-read.js';

const MAX_SHOWN = 30;
const show = (v) => (v == null || v === '' ? '(empty)' : String(v).length > 40 ? String(v).slice(0, 39) + '…' : String(v));

/** Download rows as CSV. Pass the rows currently on screen to export a filtered list. */
export function exportCsv(specKey, rows = store[SPECS[specKey].table]) {
  const spec = SPECS[specKey];
  downloadText(`${spec.file}-${todayIST()}.csv`, toCSV(exportColumns(specKey), rows));
  toast(`Exported ${rows.length} ${spec.noun}${rows.length === 1 ? '' : 's'}.${specKey === 'leads' ? ' The file holds personal data: keep it private.' : ''}`);
}

const templateCsv = (specKey) => exportColumns(specKey).map((c) => c.key).join(',') + '\r\n';

export function openImport(specKey) {
  if (!isOwner()) return toast('Only the owner can import.', { kind: 'warn' });
  const spec = SPECS[specKey];
  const d = dialog({
    title: `Import ${spec.noun}s from a file`, wide: true,
    body: `
      <p class="small muted">Existing ${spec.noun}s are <strong>matched</strong> by ${esc(spec.keys.map((k) => k.name).join(', then '))} and only filled-in cells are changed.
        You will see every change before anything is saved.</p>
      <div class="row" style="align-items:end">
        <label class="field" style="flex:1"><span>CSV or Excel file</span><input type="file" id="imp-file" accept=".csv,.xlsx,.xls,text/csv"></label>
        <button class="btn btn-sm" data-act="template">Download empty template</button>
      </div>
      <p class="small muted">The file is read on this computer and is not uploaded anywhere. Only what you apply is saved.</p>
      <div id="imp-sheet"></div>
      ${specKey === 'leads' ? `<div style="margin:8px 0">
        <div class="small" style="display:flex;gap:8px;align-items:center;margin:4px 0"><input type="checkbox" id="imp-due" checked style="width:auto"><label for="imp-due" style="display:inline">Put new leads that are still worth calling in <strong>Call next</strong> today</label></div>
        <div class="small" style="display:flex;gap:8px;align-items:center;margin:4px 0"><input type="checkbox" id="imp-prio" checked style="width:auto"><label for="imp-prio" style="display:inline">Set priority from ICP fit (A = 1, B = 2, Exclude = 3) for new leads</label></div>
      </div>` : ''}
      <div id="imp-out" aria-live="polite"></div>`,
  });
  const out = $('#imp-out', d.el);
  let plan = null, text = '', book = null;
  const optsNow = () => ({ newLeadDue: $('#imp-due', d.el)?.checked ? 'today' : null, priorityFromIcp: !!$('#imp-prio', d.el)?.checked });
  const replan = () => { plan = planImport(text, specKey, store[spec.table], optsNow()); render(); };
  d.el.addEventListener('change', (e) => { if (text && (e.target.id === 'imp-due' || e.target.id === 'imp-prio')) replan(); });

  $('[data-act=template]', d.el).addEventListener('click', () => downloadText(`${spec.file}-template.csv`, templateCsv(specKey)));
  $('#imp-file', d.el).addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const sheetBox = $('#imp-sheet', d.el);
    sheetBox.innerHTML = ''; out.innerHTML = ''; plan = null; text = ''; book = null;
    if (file.size > 5_000_000) { out.innerHTML = '<p class="err">That file is over 5 MB. Split it into smaller files.</p>'; return; }
    if (/\.xlsx?$/i.test(file.name)) {
      out.innerHTML = '<p class="small muted">Reading the Excel file…</p>';
      try { book = await openWorkbook(await file.arrayBuffer()); }
      catch (err) { out.innerHTML = `<p class="err">Could not read that Excel file (${esc(err.message || err)}). Try saving it as CSV.</p>`; return; }
      const usable = book.sheets.filter((s) => s.rows > 1);
      if (!usable.length) { out.innerHTML = '<p class="err">No sheet in that file has data rows.</p>'; return; }
      // Start on the sheet whose columns fit best (the most rows that would be added, changed or left as they are).
      const score = (name) => { const p = planImport(sheetToCsv(book, name), specKey, store[spec.table]); return p.add.length + p.update.length + p.unchanged; };
      const best = usable.map((s) => ({ name: s.name, n: score(s.name) })).sort((a, b) => b.n - a.n)[0].name;
      sheetBox.innerHTML = `<label class="field"><span>Which sheet?</span><select id="imp-sheetpick">${book.sheets.map((s) => `<option value="${esc(s.name)}" ${s.name === best ? 'selected' : ''}>${esc(s.name)} (${Math.max(0, s.rows - 1)} rows)</option>`).join('')}</select></label>`;
      const pick = () => { text = sheetToCsv(book, $('#imp-sheetpick', d.el).value); replan(); };
      $('#imp-sheetpick', d.el).addEventListener('change', pick);
      pick();
    } else { text = await file.text(); replan(); }
  });

  function render() {
    const n = plan.add.length + plan.update.length;
    const changeRows = plan.update.slice(0, MAX_SHOWN).map((u) => `
      <tr><td>${esc(u.label)}<div class="small muted">row ${u.row} · matched by ${esc(u.matchedBy)}</div></td>
        <td>${Object.entries(u.changes).map(([k, [o, v]]) => `<div class="small"><strong>${esc(fieldLabel(k))}</strong>: <span class="muted">${esc(show(o))}</span> → ${esc(show(v))}</div>`).join('')}</td></tr>`).join('');
    out.innerHTML = `
      <div class="row" style="margin:12px 0">
        <span class="pill ok">${plan.add.length} new</span><span class="pill accent">${plan.update.length} changed</span>
        <span class="pill">${plan.unchanged} unchanged</span><span class="pill ${plan.errors.length ? 'danger' : ''}">${plan.errors.length} with problems</span>
      </div>
      ${plan.ignoredColumns.length ? `<p class="small muted">Columns not imported (no matching field): ${esc(plan.ignoredColumns.join(', '))}</p>` : ''}
      ${plan.extraPhones ? `<p class="small muted">${plan.extraPhones} new ${spec.noun}${plan.extraPhones === 1 ? ' has' : 's have'} a second phone number in the cell; the first is used and the rest go into Notes.</p>` : ''}
      ${plan.scheduled ? `<p class="small muted">${plan.scheduled} new ${spec.noun}${plan.scheduled === 1 ? '' : 's'} will appear in Call next today.</p>` : ''}
      ${plan.errors.length ? `<details open><summary><strong>Rows that will be skipped</strong></summary><ul class="plain small">${plan.errors.slice(0, MAX_SHOWN).map((e) => `<li>Row ${e.row}: ${esc(e.problems.join('; '))}</li>`).join('')}
        ${plan.errors.length > MAX_SHOWN ? `<li class="muted">…and ${plan.errors.length - MAX_SHOWN} more</li>` : ''}</ul></details>` : ''}
      ${plan.add.length ? `<details><summary><strong>New ${spec.noun}s (${plan.add.length})</strong></summary><ul class="plain small">${plan.add.slice(0, MAX_SHOWN).map((a) => `<li>${esc(a.label)} <span class="muted">row ${a.row}</span></li>`).join('')}
        ${plan.add.length > MAX_SHOWN ? `<li class="muted">…and ${plan.add.length - MAX_SHOWN} more</li>` : ''}</ul></details>` : ''}
      ${plan.update.length ? `<details open><summary><strong>Changes to existing ${spec.noun}s (${plan.update.length})</strong></summary>
        <div class="table-wrap"><table class="table"><tbody>${changeRows}</tbody></table></div>
        ${plan.update.length > MAX_SHOWN ? `<p class="small muted">…and ${plan.update.length - MAX_SHOWN} more, all applied.</p>` : ''}</details>` : ''}
      <div class="row end" style="margin-top:14px">
        <button class="btn" data-act="backup">Back up current ${spec.noun}s first</button>
        <button class="btn btn-primary" data-act="apply" ${n ? '' : 'disabled'}>Apply ${n} change${n === 1 ? '' : 's'}</button>
      </div>
      <p class="small muted" id="imp-progress" role="status"></p>`;
    $('[data-act=backup]', out).addEventListener('click', () => exportCsv(specKey));
    $('[data-act=apply]', out).addEventListener('click', apply);
  }

  async function apply() {
    const btn = $('[data-act=apply]', out);
    btn.disabled = true;
    const progress = $('#imp-progress', out);
    const total = plan.add.length + plan.update.length;
    let done = 0, failed = [];
    const tick = () => { progress.textContent = `Saving ${done} of ${total}…`; };
    tick();
    const res = await addRows(spec.table, plan.add, (n) => { done = n; tick(); });
    failed.push(...res.failed.map((f) => `row ${f.row} (${f.label}): ${f.message}`));
    for (const u of plan.update) {
      try { await patchRow(spec.table, u.id, Object.fromEntries(Object.entries(u.changes).map(([k, [, v]]) => [k, v]))); }
      catch { failed.push(`row ${u.row} (${u.label})`); }
      done++; tick();
    }
    d.close();
    const ok = total - failed.length;
    toast(failed.length
      ? `Imported ${ok} of ${total}. Could not save: ${failed.slice(0, 5).join(', ')}${failed.length > 5 ? '…' : ''}`
      : `Imported ${ok} ${spec.noun}${ok === 1 ? '' : 's'}.`, { kind: failed.length ? 'warn' : 'info', ms: 9000 });
  }
}
