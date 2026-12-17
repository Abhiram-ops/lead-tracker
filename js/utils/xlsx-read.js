// Read an Excel workbook in the browser and hand one sheet to the CSV importer as text.
// The file never leaves the computer. The reader library (vendor/xlsx.mjs, SheetJS 0.20.3, Apache-2.0)
// is loaded only when someone actually picks an Excel file.
import { toCSV } from './csv.js';

let lib = null;
export async function loadXlsx() {
  lib = lib || import(new URL('../../vendor/xlsx.mjs', import.meta.url).href);
  return lib;
}

const pad = (n) => String(n).padStart(2, '0');
/** A cell value as plain text. Dates become 2026-03-18, or a full timestamp when they carry a time of day. */
export function cellText(v) {
  if (v == null) return '';
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return '';
    const day = `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
    return v.getHours() || v.getMinutes() || v.getSeconds() ? `${day}T${pad(v.getHours())}:${pad(v.getMinutes())}:${pad(v.getSeconds())}` : day;
  }
  if (typeof v === 'number') return Number.isInteger(v) ? v.toFixed(0) : String(v);
  return String(v);
}

/** Open a workbook from bytes. Returns { wb, sheets: [{ name, rows }] } with row counts for the picker. */
export async function openWorkbook(bytes) {
  const X = await loadXlsx();
  const wb = X.read(bytes, { type: 'array', cellDates: true });
  const sheets = wb.SheetNames.map((name) => ({ name, rows: sheetRows(X, wb, name).length }));
  return { wb, sheets, X };
}

function sheetRows(X, wb, name) {
  const grid = X.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '', blankrows: false });
  return grid.map((r) => r.map(cellText)).filter((r) => r.some((c) => c.trim() !== ''));
}

/** One sheet as CSV text (first row = headers). */
export function sheetToCsv({ X, wb }, name) {
  const rows = sheetRows(X, wb, name);
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const [head, ...body] = rows;
  const seen = new Map();
  const cols = Array.from({ length: width }, (_, i) => {
    const base = String(head[i] ?? '').trim() || `column ${i + 1}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    return { key: n > 1 ? `${base} (${n})` : base, i };
  });
  return toCSV(cols, body.map((r) => Object.fromEntries(cols.map((c) => [c.key, r[c.i] ?? '']))));
}
