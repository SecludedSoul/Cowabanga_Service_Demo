/** Case-insensitive search: every word typed must appear in at least one of the fields ("marg med" finds Margherita / Medium). */
export function matchesQuery(query: string, ...fields: Array<string | null | undefined>): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = fields.filter(Boolean).join(' ').toLowerCase();
  return words.every((w) => haystack.includes(w));
}
