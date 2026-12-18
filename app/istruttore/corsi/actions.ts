'use server';
import {revalidatePath} from 'next/cache';
import {redirect} from 'next/navigation';
import {requireStaff,requireUser} from '@/lib/security';
import {dateValue,uuidValue} from '@/lib/course-tools';
import {courseViewHref} from '@/lib/course-ui';

const instructorHref=(id:string)=>'/istruttore?tab=allievi&edizione='+id;
const val=(form:FormData,name:string)=>String(form.get(name)??'').trim();
const errors:Record<string,string>={
 '42501':'Operazione non autorizzata per questo corso.',
 'P3427':'Allievo o domanda non disponibile per il corso.',
 'P3428':'La segreteria deve prima verificare l’identità e collegare l’anagrafica.',
 'P3413':'Il corso o l’iscrizione non consentono questa assegnazione.',
 'P3521':'Serve una deroga motivata della segreteria per assegnare questa persona.',
 'P3701':'La tessera è stata aggiornata. Ricarica la tabella.',
 'P3703':'Verifica dati, scadenza, posizione stagionale e stato della tessera.',
 '23505':'Il numero FIPSAS o il record è già presente.',
 '55P03':'La pratica è in aggiornamento. Riprova tra poco.',
 '40001':'Il corso è cambiato mentre lo modificavi. Ricarica la scheda.',
};
function refresh(id:string){
 revalidatePath('/istruttore');
 revalidatePath(`/gestionale/corsi/${id}`);
 revalidatePath('/gestionale/richieste');
}
export async function assignCourseLearner(form:FormData){
 const {supabase}=await requireUser();
 let id:string,request:string|null,person:string|null;
 try{
  id=uuidValue(form,'edizione_id');
  request=val(form,'richiesta_id')?uuidValue(form,'richiesta_id'):null;
  person=val(form,'persona_id')?uuidValue(form,'persona_id'):null;
 }catch{return {error:'Seleziona un corso e un allievo validi.'};}
 const {error}=await supabase.rpc('assegna_allievo_didattica',{
  p_edizione:id,p_domanda:request,p_persona:person,p_cf:val(form,'codice_fiscale')||null,p_motivo:val(form,'deroga_motivo')||null,
 });
 if(error)return {error:errors[error.code]??'Assegnazione non riuscita. Controlla i dati e i requisiti del corso.'};
 refresh(id);
 if(form.get('origine')==='segreteria')redirect(courseViewHref(id,'allievi','preiscrizione_registrata'));
 redirect(instructorHref(id));
}
export async function verifyCourseLearner(form:FormData){
 const {supabase}=await requireUser();
 let id:string,enrollment:string;
 try{id=uuidValue(form,'edizione_id');enrollment=uuidValue(form,'iscrizione_id');}
 catch{return {error:'Iscrizione non valida.'};}
 if(form.get('requisiti_specifici_verificati')!=='on')return {error:'Conferma i requisiti specifici verificati.'};
 const {data,error}=await supabase.rpc('verifica_allievo_didattica',{p_iscrizione:enrollment,p_tutore:form.get('tutore_verificato')==='on'});
 if(error)return {error:errors[error.code]??'Verifica non salvata. Controlla lo stato dell’iscrizione.'};
 refresh(id);
 if(form.get('origine')==='segreteria')redirect(courseViewHref(id,'allievi','verifica_riserva_salvata'));
 redirect(instructorHref(id)+(data==='iscritto'?'&msg=riserva_salvata':'&msg=verifica_salvata'));
}
export async function saveCourseFipsas(form:FormData){
 const {supabase}=await requireStaff();
 let id:string,enrollment:string,issued:string,expires:string|null,operation:string;
 try{
  id=uuidValue(form,'edizione_id');enrollment=uuidValue(form,'iscrizione_id');operation=uuidValue(form,'operazione_id');
  issued=dateValue(form,'emessa_il');expires=val(form,'scade_il')?dateValue(form,'scade_il'):null;
 }catch{return {error:'Verifica il riferimento e le date della tessera.'};}
 const number=val(form,'numero'),revision=val(form,'revisione');
 if(!number||number.length>200||revision&&!/^\d+$/.test(revision))return {error:'Controlla il numero della tessera.'};
 const {error}=await supabase.rpc('salva_fipsas_allievo',{
  p_iscrizione:enrollment,p_numero:number,p_emessa:issued,p_scade:expires,p_revisione:revision||null,p_operazione:operation,
 });
 if(error)return {error:errors[error.code]??'Tessera non salvata. Verifica i dati.'};
 refresh(id);
 revalidatePath('/gestionale/moduli/tesseramenti');
 redirect(courseViewHref(id,'allievi','fipsas_salvata'));
}
export async function saveInstructorEdition(form:FormData){
 const {supabase}=await requireUser();
 const name=val(form,'nome'),notes=val(form,'note');
 if(!name||name.length>160||notes.length>2000)return {error:'Controlla nome e note del corso.'};
 let data:unknown,error:{code:string}|null;
 try{
  if(form.has('edizione_id')){
   ({data,error}=await supabase.rpc('configura_edizione_istruttore',{
    p_edizione:uuidValue(form,'edizione_id'),p_nome:name,p_note:notes||null,
    p_stato_atteso:val(form,'stato_atteso'),p_attiva:form.get('attiva')==='on',
   }));
  }else{
   ({data,error}=await supabase.rpc('crea_edizione_istruttore',{
    p_corso:uuidValue(form,'corso_id'),p_stagione:uuidValue(form,'stagione_id'),p_nome:name,p_note:notes||null,
    p_inizio:dateValue(form,'inizio'),p_fine:dateValue(form,'fine'),
   }));
  }
 }catch{return {error:'Controlla i dati del corso.'};}
 if(error||typeof data!=='string')return {error:errors[error?.code??'']??'Salvataggio non riuscito. Controlla le date della stagione e la tua qualifica.'};
 refresh(data);
 redirect(instructorHref(data)+'&msg=corso_salvato');
}
