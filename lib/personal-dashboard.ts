/** Presentation priority only; no eligibility, role, or membership decisions. */
export function adaptiveLessonFirst(hasLesson:boolean,requestState:string|null|undefined,ownActive:boolean,representedOnly:boolean){
 return hasLesson&&(!requestState||requestState==='approvata')&&(ownActive||representedOnly);
}
