/** Quote every cell and neutralise spreadsheet formula injection (leading = + - @ tab CR). */
export function csvCell(v: string | number): string {
  const s = String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** UTF-8 BOM so Excel reads Thai names correctly. */
export function toCsv(header: string[], rows: Array<Array<string | number>>): string {
  return '\uFEFF' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}
