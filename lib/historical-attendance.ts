/** Historical attendance must survive a later withdrawal or rejection.
 * Only currently eligible learners remain editable. Never invent absent rows.
 */
export function historicalAttendance<T extends {persona_id:string}>(records:T[],activeLearners:readonly {persona_id:string}[]){
 const active=new Set(activeLearners.map(x=>x.persona_id));
 return records.filter(row=>!active.has(row.persona_id));
}

/** Own attendance history is independent of current course access.
 * Lesson details remain limited to the specific person's authorized enrollment.
 */
export function personalAttendanceHistory<T extends {id:string;persona_id:string;lezione_id:string;registrata_il:string},L extends {id:string;edizione_id:string}>(records:T[],ownedIds:readonly string[],lessons:L[],enrollments:readonly {persona_id:string;edizione_id:string}[]){
 const owned=new Set(ownedIds),byId=new Map(lessons.map(l=>[l.id,l]));
 const active=new Set(enrollments.map(e=>e.persona_id+':'+e.edizione_id));
 return records.filter(r=>owned.has(r.persona_id)).map(record=>{
  const lesson=byId.get(record.lezione_id);
  return {record,lesson:lesson&&active.has(record.persona_id+':'+lesson.edizione_id)?lesson:null};
 }).sort((a,b)=>b.record.registrata_il.localeCompare(a.record.registrata_il)||a.record.id.localeCompare(b.record.id));
}
