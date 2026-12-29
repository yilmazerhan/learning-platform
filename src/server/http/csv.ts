/**
 * CSV export — API.md: "CSV is streamed with a `text/csv` content type and
 * a formula-injection guard on leading `= + - @` characters." SECURITY.md's
 * control table spells out the exact guard: leading `= + - @ \t \r` get a
 * `'` prefix, the standard mitigation for a spreadsheet app treating an
 * exported cell as a formula. Shared by every CSV-exporting route (reports,
 * audit logs) — one guard, not one per feature.
 */
/**
 * A spreadsheet starts a new cell (or row) at a comma, a semicolon (the list
 * separator of many locales, Turkish included), a tab or any line break (a
 * lone CR as well as CRLF), and ignores spaces before the first character. So
 * the guard is applied at the start of the value AND after each of those
 * separators plus spaces: a dangerous character `= + - @ \t \r` there gets a
 * `'` in front. Every cell is also quoted, so no separator is ever read raw.
 */
const AFTER_SEPARATOR = /(^|[,;\t\r\n])([ ]*)(?=[=+\-@\t\r])/g;

function escapeCell(value: string): string {
  const guarded = value.replace(AFTER_SEPARATOR, "$1$2'");
  return `"${guarded.replace(/"/g, '""')}"`;
}

/** Renders a flat array of objects as CSV — first row is the given column headers. */
export function toCsv<T extends object>(
  rows: T[],
  columns: { key: keyof T; header: string }[],
): string {
  const lines = [columns.map((c) => escapeCell(c.header)).join(",")];
  for (const row of rows) {
    lines.push(
      columns.map((c) => escapeCell(String(row[c.key] ?? ""))).join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}
