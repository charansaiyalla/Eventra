/**
 * CSV for spreadsheet exports (RFC 4180 quoting + formula-injection guard).
 *
 * A cell starting with = + - @ (or tab / carriage return) is executed as a
 * formula by Excel, Sheets and LibreOffice. Such cells are prefixed with a
 * single quote so they are shown as text (OWASP "CSV injection"). Numbers we
 * produce ourselves (amounts) are passed as numbers and never prefixed.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export type CsvCell = string | number | boolean | null | undefined | Date;

export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  let text = value instanceof Date ? value.toISOString() : value;
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header: string[], rows: CsvCell[][]): string {
  // BOM so Excel opens UTF-8 (₹, names) correctly; CRLF per RFC 4180.
  return '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** Paise → "1499.50" (string arithmetic, no float rounding). */
export function paiseToDecimal(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
