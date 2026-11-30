/** Accent-insensitive, order-independent matching for already authorized local lists. */
export function foldSearch(value:string){
 return value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLocaleLowerCase('it').replace(/['’‘ʼ]/g,' ').replace(/\s+/g,' ').trim();
}
export function localSearchTerms(query:string){
 return foldSearch(query).split(' ').filter(Boolean);
}
export function matchesLocalSearch(label:string,terms:readonly string[]){
 const folded=foldSearch(label);
 return terms.every(term=>folded.includes(term));
}
