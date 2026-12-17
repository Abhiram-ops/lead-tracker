// Minimal CSV reader/writer (RFC 4180: quotes, commas and line breaks inside quotes, BOM). No dependencies.

/** Text -> array of rows (arrays of strings). Blank lines are skipped unless keepBlank (so row numbers match the spreadsheet). */
export function parseCSV(text, { keepBlank = false } = {}) {
  const src = String(text ?? '').replace(/^﻿/, '');
  const rows = [];
  let row = [], cell = '', quoted = false, i = 0, touched = false;
  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => { endCell(); if (keepBlank || row.some((c) => c.trim() !== '') || touched) rows.push(row); row = []; touched = false; };
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === '') { quoted = true; touched = true; i++; continue; }
    if (ch === ',') { endCell(); i++; continue; }
    if (ch === '\r') { if (src[i + 1] === '\n') i++; endRow(); i++; continue; }
    if (ch === '\n') { endRow(); i++; continue; }
    cell += ch; i++;
  }
  if (cell !== '' || row.length) endRow();
  return keepBlank ? rows : rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Rows (first row = headers) -> array of objects. Duplicate or empty headers are ignored. */
export function rowsToObjects(rows) {
  if (!rows.length) return { headers: [], records: [] };
  const headers = rows[0].map((h) => h.trim());
  const records = [];
  rows.slice(1).forEach((r, n) => {
    if (r.every((x) => x.trim() === '')) return; // blank line (still counted in the row number)
    const o = { __row: n + 2 }; // spreadsheet row number, for error messages
    headers.forEach((h, k) => { if (h && !(h in o)) o[h] = (r[k] ?? '').trim(); });
    records.push(o);
  });
  return { headers, records };
}

// A cell starting with = + - @ can run as a formula when the file is opened in Excel/Sheets.
// "+44…" and "-5" (digits only) are harmless and must round-trip, so only guard real formulas.
const looksLikeFormula = (s) => /^[=@\t\r]/.test(s) || /^[+-](?![0-9.]*$)/.test(s);

export const guardCell = (v) => { const s = String(v ?? ''); return looksLikeFormula(s) ? `'${s}` : s; };
/** Undo guardCell when reading a file back in. */
export const unguardCell = (s) => (/^'[=@+\-\t\r]/.test(s) ? s.slice(1) : s);

const quote = (s) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** columns: [{ key, ... }]; rows: objects. Returns CSV text (CRLF line ends, UTF-8 BOM added by the caller if wanted). */
export function toCSV(columns, rows) {
  const head = columns.map((c) => quote(c.key)).join(',');
  const body = rows.map((r) => columns.map((c) => quote(guardCell(r[c.key]))).join(','));
  return [head, ...body].join('\r\n') + '\r\n';
}

/** Trigger a browser download of text as a file (user-initiated). */
export function downloadText(filename, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob(['﻿', text], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
