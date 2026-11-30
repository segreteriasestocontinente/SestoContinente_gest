/** Historical attendance must survive a later withdrawal or rejection.
 * Only currently eligible learners remain editable. Never invent absent rows.
 */
export function historicalAttendance<T extends {persona_id:string}>(records:T[],activeLearners:readonly {persona_id:string}[]){
 const active=new Set(activeLearners.map(x=>x.persona_id));
 return records.filter(row=>!active.has(row.persona_id));
}
