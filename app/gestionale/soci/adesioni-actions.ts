'use server';
import {requireStaff} from '@/lib/security';
import {revalidatePath} from 'next/cache';
import {isGuidedKind} from '@/lib/adhesion-workflow';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function guidedAdhesionAction(form:FormData){
 const {supabase}=await requireStaff();
 const tipo=String(form.get('tipo_adesione')??''),persona=String(form.get('persona_id')??''),stagione=String(form.get('stagione_id')??''),id=String(form.get('adesione_id')??''),rev=String(form.get('revisione_sempl')??''),request=String(form.get('richiesta_id')??'');
 const transition=tipo==='attiva'||tipo==='riattiva';
 if(!isGuidedKind(tipo)||!uuid.test(persona)||!uuid.test(stagione)||!uuid.test(request)||form.get('conferma_adesione')!=='on'||(transition?(!uuid.test(id)||!/^\d+$/.test(rev)||!Number.isSafeInteger(Number(rev))||Number(rev)<1||Number(rev)>2147483647):Boolean(id||rev)))return {error:'Controlla i dati e conferma esplicitamente l’operazione.'};
 const {data,error}=await supabase.rpc('transizione_adesione_sempl',{p_tipo:tipo,p_persona:persona,p_stagione:stagione,p_id:id||null,p_revisione:rev?Number(rev):null,p_conferma:true,p_richiesta:request});
 if(error||!data){
  if(transition){
   const current=await supabase.from('adesioni').select('id,stato,revisione_sempl').eq('id',id).eq('persona_id',persona).eq('stagione_id',stagione).maybeSingle();
   if(current.data?.stato==='attiva'){revalidatePath('/gestionale/soci/'+persona);return}
   if(current.error||!current.data)return {error:'Impossibile rileggere l’adesione. Riapri la scheda prima di procedere.',href:'/gestionale/soci/'+persona+'?tab=adesioni'};
  }
  if(!error)return {error:'Risposta incompleta. Ricarica la scheda per verificare lo stato.'};
  if(error.code==='23505')return {error:'Esiste già un’adesione per la stagione selezionata.',href:'/gestionale/soci/'+persona+'?tab=adesioni'};
  if(error.code==='P3902'||error.code==='P3901')return {error:'Attivazione sospesa. Verifica la qualifica o registra prima la deliberazione del Consiglio Direttivo.',href:'/organi-sociali/cda-v14?tab=ammissioni'};
  if(error.code==='P3913')return {error:'La pratica è collegata al CdA oppure la delibera non è verificabile. Usa la procedura del Consiglio.'};
  if(error.code==='P3914')return {error:'Stagione attiva non disponibile. Ricarica la scheda prima di rinnovare.'};
  if(['P3911','P3912','55P03','40P01','40001'].includes(error.code??''))return {error:'Situazione cambiata o operazione concorrente. Controlla la scheda prima di riprovare.',href:'/gestionale/soci/'+persona+'?tab=adesioni'};
  return {error:'Adesione non confermata. Riapri la scheda e controlla stagione, qualifica e delibera.'};
 }
 if(!data||!uuid.test(String(data.id??''))||data.persona_id!==persona||data.stagione_id!==stagione||data.tipo!==tipo||data.stato!==(transition?'attiva':'da_perfezionare')||(transition&&data.id!==id))return {error:'Esito non verificabile. Controlla la scheda prima di riprovare.',href:'/gestionale/soci/'+persona+'?tab=adesioni'};
 revalidatePath('/gestionale/soci');revalidatePath('/gestionale/soci/'+persona);revalidatePath('/gestionale/moduli/adesioni');revalidatePath('/gestionale/adesioni-da-gestire');revalidatePath('/gestionale/corsi');revalidatePath('/area-personale');
 // The client EditForm needs a normal resolved result. A redirect thrown here
 // is caught as a failed save even after the database transaction committed.
 return;
}
