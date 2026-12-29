/**
 * Accent- and case-insensitive text matching for the table search boxes, so
 * "ozdemir" finds "Özdemir" and "istanbul" finds "İstanbul" (Turkish dotted and
 * dotless i fold to a plain i).
 */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ı/g, "i")
    .toLowerCase();
}

/** True when every whitespace-separated word of `query` occurs in `haystack`. An empty query matches everything. */
export function matchesQuery(haystack: string, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = fold(haystack);
  return words.every((w) => text.includes(w));
}
