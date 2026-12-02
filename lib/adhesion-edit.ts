// SEMPL-008 / SEMPL-007: ordinary editor only; not a replacement for database ACLs.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const states=['da_perfezionare','attiva','sospesa','cessata'] as const;
type AdhesionState=typeof states[number];
export type AdhesionSnapshot={id:string;persona_id:string;stagione_id:string;stato:AdhesionState;verbale_cda_id:string|null;note:string|null;data_approvazione:string|null;revisione_sempl:number};
export const adhesionSnapshotColumns='id,persona_id,stagione_id,stato,verbale_cda_id,note,data_approvazione,revisione_sempl' as const;
const isId=(value:unknown):value is string=>typeof value==='string'&&uuid.test(value);
const isState=(value:unknown):value is AdhesionState=>typeof value==='string'&&(states as readonly string[]).includes(value);
const isNullableString=(value:unknown):value is string|null=>value===null||typeof value==='string';
export function readAdhesionSnapshot(value:unknown):AdhesionSnapshot|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const row=value as Record<string,unknown>;
 const {id,persona_id,stagione_id,stato,verbale_cda_id,note,data_approvazione,revisione_sempl}=row;
 if(!isId(id)||!isId(persona_id)||!isId(stagione_id)||!isState(stato)||!(verbale_cda_id===null||isId(verbale_cda_id))||!isNullableString(note)||!isNullableString(data_approvazione)||typeof revisione_sempl!=='number'||!Number.isSafeInteger(revisione_sempl)||revisione_sempl<1||revisione_sempl>2147483647)return null;
 return {id,persona_id,stagione_id,stato,verbale_cda_id,note,data_approvazione,revisione_sempl};
}
export function parseAdhesionSnapshot(raw:unknown):AdhesionSnapshot|null{
 if(typeof raw!=='string'||raw.length>262144)return null;
 try{return readAdhesionSnapshot(JSON.parse(raw));}catch{return null;}
}
const sameSnapshot=(a:AdhesionSnapshot,b:AdhesionSnapshot)=>a.id===b.id&&a.persona_id===b.persona_id&&a.stagione_id===b.stagione_id&&a.stato===b.stato&&a.verbale_cda_id===b.verbale_cda_id&&a.note===b.note&&a.data_approvazione===b.data_approvazione&&a.revisione_sempl===b.revisione_sempl;
type Failure={ok:false;error:string;field?:string};
type Success={ok:true;expected:AdhesionSnapshot;verbale:string|null};
export function validateAdhesionEdit(id:string,raw:unknown,current:unknown,changes:Record<string,unknown>):Failure|Success{
 const expected=parseAdhesionSnapshot(raw),actual=readAdhesionSnapshot(current);
 if(!expected||expected.id!==id||!actual||actual.id!==id)return {ok:false,error:'Adesione non verificabile. Riapri la scheda prima di salvare.'};
 if(!sameSnapshot(expected,actual))return {ok:false,error:'L’adesione è cambiata. Riapri la scheda prima di salvare.'};
 if(changes.persona_id!==actual.persona_id||changes.stagione_id!==actual.stagione_id)return {ok:false,error:'Persona e stagione dell’adesione non sono modificabili da questo modulo.'};
 const requested=changes.verbale_cda_id;
 if(!(requested===null||isId(requested)))return {ok:false,field:'verbale_cda_id',error:'Riferimento alla delibera non valido.'};
 if(actual.verbale_cda_id&&requested&&requested!==actual.verbale_cda_id)return {ok:false,field:'verbale_cda_id',error:'Il riferimento storico alla delibera non può essere sostituito da questo modulo.'};
 return {ok:true,expected,verbale:actual.verbale_cda_id??requested};
}
// Derive navigation only from the actual successful insert response, never from form input.
export function createdMemberHref(saved:unknown,destination:unknown='adesioni'):string|null{
 if(!saved||typeof saved!=='object'||Array.isArray(saved))return null;
 const id=(saved as Record<string,unknown>).id;
 return isId(id)&&(destination==='adesioni'||destination==='anagrafica')?`/gestionale/soci/${id}?tab=${destination}&msg=elemento_salvato`:null;
}
