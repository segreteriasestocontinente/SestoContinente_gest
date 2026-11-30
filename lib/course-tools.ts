// Utility pure condivise tra le schermate e le azioni server della Fase 3.2.
export const COURSE_STATES=['programmato','attivo','concluso','annullato'] as const;
export const ENROLLMENT_STATES=['in_attesa','iscritto','ritirato','concluso','respinto'] as const;
export const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function textValue(form:FormData,name:string,max=200):string{
 const value=String(form.get(name)??'').trim();
 if(value.length>max)throw new Error('Campo troppo lungo');
 return value;
}
export function uuidValue(form:FormData,name:string):string{
 const v=textValue(form,name,40);if(!UUID_RE.test(v))throw new Error('Identificativo non valido');return v;
}
export function isCalendarDate(value:string):boolean{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith('0000-'))return false;
 const parsed=new Date(`${value}T12:00:00Z`);
 return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
}
export function todayRome(now:Date=new Date()):string{
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const part=(type:string)=>parts.find(p=>p.type===type)?.value;
 return `${part('year')}-${part('month')}-${part('day')}`;
}
export function dateValue(form:FormData,name:string):string{
 const v=textValue(form,name,10);
 if(!isCalendarDate(v))
  throw new Error('Data non valida');
 return v;
}
export function asRomeISO(local:string):string{
 // L'input datetime-local non comprende il fuso. Interpretarlo esplicitamente come ora di Roma,
 // rifiutando gli orari inesistenti o ambigui al cambio tra ora solare e legale.
 const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
 if(!m)throw new Error('Indicare data e ora in formato valido');
 const [y,mo,d,h,min]=m.slice(1).map(Number);
 if(mo<1||mo>12||d<1||d>31||h>23||min>59)throw new Error('Data e ora non valide');
 const naive=Date.UTC(y,mo-1,d,h,min);
 const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const candidates=[1,2].map(offset=>new Date(naive-offset*3600_000)).filter(candidate=>{
  const p=Object.fromEntries(fmt.formatToParts(candidate).filter(x=>x.type!=='literal').map(x=>[x.type,Number(x.value)]));
  return p.year===y&&p.month===mo&&p.day===d&&p.hour===h&&p.minute===min;
 });
 if(candidates.length!==1)throw new Error('Ora inesistente o ambigua per il cambio di orario italiano');
 return candidates[0].toISOString();
}
export function formatRome(value:string|null|undefined):string{
 if(!value)return '—';
 return new Intl.DateTimeFormat('it-IT',{timeZone:'Europe/Rome',dateStyle:'short',timeStyle:'short'}).format(new Date(value));
}
export function courseName(type:string,level:number|null){return type==='ARA'?`ARA · Livello ${level??'—'}`:type==='APNEA'?'Apnea':'Nuoto libero';}
export function detailHref(id:string,msg?:string){return `/gestionale/corsi/${encodeURIComponent(id)}${msg?`?msg=${encodeURIComponent(msg)}`:''}`;}

/** Accept the existing combined editor or the date/time fields used by the calendar. */
export function lessonInterval(form:FormData){
 const local=(key:'inizio'|'fine')=>form.has('giorno_'+key)||form.has('ora_'+key)?dateValue(form,'giorno_'+key)+'T'+textValue(form,'ora_'+key,5):textValue(form,key,16);
 const inizio=asRomeISO(local('inizio')),fine=asRomeISO(local('fine'));
 if(fine<=inizio)throw new Error('Intervallo non valido');
 return {inizio,fine};
}

export type AttendanceSnapshot={id:string|null;presente:boolean|null;nota_didattica:string|null};
export function attendanceSnapshot(row?:{id:string;presente:boolean|null;nota_didattica?:string|null}):AttendanceSnapshot{
 return {id:row?.id??null,presente:row?.presente??null,nota_didattica:row?.nota_didattica??null};
}
export function parseAttendanceSnapshot(raw:FormDataEntryValue|null):AttendanceSnapshot|null{
 if(typeof raw!=='string'||raw.length>15000)return null;
 try{const x=JSON.parse(raw);if(!x||typeof x!=='object'||!(x.id===null||(typeof x.id==='string'&&UUID_RE.test(x.id)))||!(x.presente===null||typeof x.presente==='boolean')||!(x.nota_didattica===null||typeof x.nota_didattica==='string'))return null;
 if(x.id===null&&(x.presente!==null||x.nota_didattica!==null))return null;
 return {id:x.id,presente:x.presente,nota_didattica:x.nota_didattica};}catch{return null;}
}
