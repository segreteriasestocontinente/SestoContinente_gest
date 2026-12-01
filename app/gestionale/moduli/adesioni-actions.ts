'use server';
import {requireAdmin} from '@/lib/security';
import {parseAdhesionSnapshot,readAdhesionSnapshot,adhesionSnapshotColumns} from '@/lib/adhesion-edit';
import {revalidatePath} from 'next/cache';
import {redirect} from 'next/navigation';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function rettificaAdesioneStrutturale(form:FormData){
 const {supabase}=await requireAdmin();
 const expected=parseAdhesionSnapshot(form.get('adesione_attesa'));
 const person=String(form.get('persona_id')??''),season=String(form.get('stagione_id')??''),reason=String(form.get('motivo')??'').trim();
 if(!expected||!uuid.test(person)||!uuid.test(season)||reason.length<5||reason.length>500||form.get('conferma')!=='on')return {error:'Controlla i dati e conferma esplicitamente la rettifica.'};
 const before=await supabase.from('adesioni').select(adhesionSnapshotColumns).eq('id',expected.id).maybeSingle();
 const actual=readAdhesionSnapshot(before.data);
 if(before.error||!actual||actual.id!==expected.id||actual.revisione_sempl!==expected.revisione_sempl||actual.persona_id!==expected.persona_id||actual.stagione_id!==expected.stagione_id)return {error:'Adesione cambiata. Riapri la scheda prima di decidere.'};
 const {data,error}=await supabase.rpc('rettifica_adesione_strutturale_sempl',{p_id:expected.id,p_revisione:expected.revisione_sempl,p_persona:person,p_stagione:season,p_motivo:reason,p_conferma:true});
 if(error){
  if(error.code==='P3903')return {error:'Rettifica non consentita: esistono dati collegati oppure la provenienza non è verificabile. Nessun dato trasferito.'};
  if(error.code==='23505')return {error:'Esiste già un’adesione per la persona e la stagione selezionate.'};
  if(['P3902','55P03','40001','40P01'].includes(error.code??''))return {error:'Conflitto: riapri la scheda e verifica lo stato effettivo.'};
  return {error:'Rettifica non confermata. Verifica lo stato prima di riprovare.'};
 }
 if(!data||data.id!==expected.id||data.persona_id!==person||data.stagione_id!==season||data.revisione_sempl!==expected.revisione_sempl+1||!uuid.test(String(data.rettifica_id??'')))return {error:'Esito non verificabile. Controlla la scheda prima di riprovare.'};
 revalidatePath('/gestionale/moduli/adesioni');revalidatePath('/gestionale/soci');
 revalidatePath('/gestionale/soci/'+expected.persona_id);revalidatePath('/gestionale/soci/'+person);
 revalidatePath('/gestionale/corsi');revalidatePath('/area-personale');
 redirect('/gestionale/soci/'+person+'?tab=adesioni&msg=elemento_salvato');
}
