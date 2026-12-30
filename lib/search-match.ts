/** Accent-insensitive, order-independent matching for already authorized local lists. */
export function foldSearch(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('it')
    .replace(/['’‘ʼ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
export function localSearchTerms(query: string) {
  return foldSearch(query).split(' ').filter(Boolean);
}
export function matchesLocalSearch(label: string, terms: readonly string[]) {
  return matchesFoldedSearch(foldSearch(label), terms);
}
export function matchesFoldedSearch(folded: string, terms: readonly string[]) {
  const joined = folded.replace(/\s+/g, '');
  return terms.every((term) => folded.includes(term) || joined.includes(term));
}
