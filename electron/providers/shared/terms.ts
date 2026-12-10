/**
 * Split a comma- or newline-separated list of vocabulary hints into unique, trimmed terms,
 * keeping at most `max` (and cutting each to `maxLength` characters when given).
 */
function parseTerms(raw: unknown, max: number, maxLength?: number): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,\n]+/)) {
    let term = part.trim();
    if (maxLength && term.length > maxLength) term = term.slice(0, maxLength).trim();
    if (!term || seen.has(term)) continue;
    seen.add(term);
    out.push(term);
    if (out.length >= max) break;
  }
  return out;
}

export { parseTerms };
