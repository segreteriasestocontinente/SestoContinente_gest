import 'server-only';
import {requireUser} from '@/lib/security';
import {readCourseChunks} from '@/lib/course-ui';
import {reservationState} from '@/lib/course-reservation-ui';
import {todayRome} from '@/lib/area-soci';
import {tutteLePagine} from '@/lib/pagine';
type Session=Awaited<ReturnType<typeof requireUser>>;
export type AgendaItem={id:string;kind:'lesson'|'event';title:string;start:string;end:string;location:string;cancelled:boolean;courseId?:string;enrollmentIds?:string[]};
/** Scope every read to linked persons and the existing eligibility view; RLS still applies. */
export async function personalAgenda({supabase,user}:Session,includeEvents=true){
 const links=await tutteLePagine((a,b)=>supabase.from('collegamenti_persone').select('persona_id').eq('utente_id',user.id).order('persona_id').range(a,b));
 if(links.error)return {items:[] as AgendaItem[],error:true};
 const ids=(links.data??[]).map(x=>x.persona_id);
 const enroll=await readCourseChunks(ids,(g,a,b)=>supabase.from('iscrizioni_corsi').select('id,edizione_id,persona_id,stato').in('persona_id',g).eq('stato','iscritto').order('id').range(a,b));
 if(enroll.error)return {items:[] as AgendaItem[],error:true};
 const rows=enroll.data??[],edIds=[...new Set(rows.map(x=>x.edizione_id))];
 const [editions,eligibility,lessons,eventAccess]=await Promise.all([
 readCourseChunks(edIds,(g,a,b)=>supabase.from('edizioni_corsi').select('id,nome,stato').in('id',g).order('id').range(a,b)),
 readCourseChunks(rows.map(x=>x.id),(g,a,b)=>supabase.from('gest_idoneita_riserva').select('id,esito').in('id',g).order('id').range(a,b)),
 readCourseChunks(edIds,(g,a,b)=>supabase.from('lezioni').select('id,edizione_id,titolo,inizio,fine,piscina_id,annullata_il').in('edizione_id',g).gte('fine',new Date().toISOString()).order('inizio').order('id').range(a,b)),
 includeEvents?supabase.rpc('area_soci_accesso'):Promise.resolve({data:false,error:null})
 ]);
 const qualified=new Set((eligibility.data??[]).filter(x=>reservationState(x.esito).state==='idonea').map(x=>x.id));
 const validLessons=(lessons.data??[]).flatMap(l=>{
  const e=editions.data?.find(x=>x.id===l.edizione_id);if(!e)return [];
  const cancelled=Boolean(l.annullata_il)||e.stato==='annullato';
  const related=rows.filter(x=>x.edizione_id===l.edizione_id&&(cancelled||qualified.has(x.id)));
  if(!related.length||(!cancelled&&!['programmato','attivo'].includes(e.stato)))return [];
  return [{l,e,cancelled,related}];
 });
 const pools=await readCourseChunks(validLessons.flatMap(x=>x.l.piscina_id?[x.l.piscina_id]:[]),(g,a,b)=>supabase.from('piscine').select('id,nome,indirizzo').in('id',g).order('id').range(a,b));
 const items:AgendaItem[]=validLessons.map(({l,e,cancelled,related})=>{const p=pools.data?.find(x=>x.id===l.piscina_id);return {id:l.id,kind:'lesson',title:e.nome+' · '+l.titolo,start:l.inizio,end:l.fine,location:p?[p.nome,p.indirizzo].filter(Boolean).join(' · '):'',cancelled,courseId:e.id,enrollmentIds:related.map(x=>x.id)};});
 let eventError=false;
 if(eventAccess.data===true&&!eventAccess.error){
  const reg=await tutteLePagine((a,b)=>supabase.from('eventi_soci_iscrizioni').select('evento_id,persona_id,stato').eq('utente_id',user.id).in('stato',['approvata','annullata']).order('id').range(a,b));
  const ownRegistrations=(reg.data??[]).filter(x=>ids.includes(x.persona_id));
  const events=await readCourseChunks(ownRegistrations.map(x=>x.evento_id),(g,a,b)=>supabase.from('eventi_soci').select('id,titolo,dal,al,destinazione,stato').in('id',g).gte('al',todayRome()).order('dal').order('id').range(a,b));
  eventError=Boolean(reg.error||events.error);
  // Cancellation overwrites both pending and approved registrations. Show only own
  // cancelled registrations for cancelled events, never as confirmed participation.
  for(const e of events.data??[]){
   if(!ownRegistrations.some(r=>r.evento_id===e.id&&(r.stato==='approvata'||(r.stato==='annullata'&&e.stato==='annullato'))))continue;
   items.push({id:e.id,kind:'event',title:e.titolo,start:e.dal,end:e.al,location:e.destinazione??'',cancelled:e.stato==='annullato'});
  }
 }
 return {items:items.sort((a,b)=>a.start.localeCompare(b.start)||a.id.localeCompare(b.id)),error:Boolean(editions.error||eligibility.error||lessons.error||pools.error||eventAccess.error||eventError)};
}
