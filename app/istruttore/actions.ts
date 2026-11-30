'use server';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {requireUser} from '@/lib/security';
import {parseAttendanceSnapshot} from '@/lib/course-tools';
const uuid=/^[0-9a-f-]{36}$/i;
export async function recordAttendance(form:FormData){
 const {supabase,user}=await requireUser();
 const {data:role}=await supabase.from('ruoli_utente').select('ruolo').eq('utente_id',user.id).eq('ruolo','istruttore').maybeSingle();
 if(!role)redirect('/?msg=permessi');
 const lezione_id=String(form.get('lezione_id')??'');
 const persona_id=String(form.get('persona_id')??'');
 const scelta=String(form.get('presente')??'');
 if(!['si','no'].includes(scelta))return {field:'presente',error:'Seleziona esplicitamente presente oppure assente.'};
 const presente=scelta==='si';
 const nota_didattica=String(form.get('nota_didattica')??'').trim().slice(0,2000);
 if(!uuid.test(lezione_id)||!uuid.test(persona_id))return {error:'Lezione o allievo non valido.'};
 const {data:lesson,error:lessonError}=await supabase.from('lezioni').select('id,edizione_id,annullata_il').eq('id',lezione_id).maybeSingle();
 if(lessonError||!lesson||lesson.annullata_il)return {error:'Lezione annullata o non accessibile.'};
 const [assigned,enrolled]=await Promise.all([supabase.rpc('insegna_edizione',{p_edizione:lesson.edizione_id}),supabase.from('iscrizioni_corsi').select('id').eq('edizione_id',lesson.edizione_id).eq('persona_id',persona_id).in('stato',['iscritto','concluso']).maybeSingle()]);
 if(assigned.error||assigned.data!==true||enrolled.error||!enrolled.data)return {error:'Allievo non autorizzato per questa lezione.'};
 const attesa=parseAttendanceSnapshot(form.get('attesa_presenza'));
 if(!attesa)return {error:'Registro non aggiornato. Ricarica prima di salvare.'};
 const modifica_nota=nota_didattica!==(attesa.nota_didattica??'');
 if(attesa.presente===presente&&!modifica_nota)return {error:'Nessuna modifica alla presenza.'};
 const {error}=await supabase.rpc('salva_presenze_confrontate',{p_lezione:lezione_id,p_righe:[{persona_id,attesa,presente,modifica_nota,nota_didattica}]});
 if(error)return {error:error.code==='P3852'?'Allievo non abilitato alla frequenza per la data della lezione.':['P3810','40001','40P01'].includes(error.code??'')?'Il registro è cambiato durante il salvataggio. Nessuna modifica applicata: ricarica e verifica le presenze.':'Presenza non salvata. Verifica assegnazione e iscrizione.'};
 revalidatePath('/istruttore');redirect('/istruttore?'+new URLSearchParams({tab:'presenze',edizione:lesson.edizione_id,lezione:lezione_id,p:String(Math.max(1,Math.min(100000,Number.parseInt(String(form.get('pagina')??'1'),10)||1))),msg:'ok'}));
}

export async function saveReservationDidacticApproval(form:FormData){
 const {supabase,user}=await requireUser();
 const {data:roles,error:roleError}=await supabase.from('ruoli_utente').select('ruolo').eq('utente_id',user.id).eq('ruolo','istruttore').maybeSingle();
 if(roleError||!roles)return {error:'Autorizzazione istruttore non verificata.'};
 const iscrizione_id=String(form.get('iscrizione_id')??''),edizione_id=String(form.get('edizione_id')??''),expected=String(form.get('approvata_attesa')??'');
 if(!uuid.test(iscrizione_id)||!uuid.test(edizione_id)||(expected&&!Number.isFinite(Date.parse(expected))))return {error:'Riserva non valida.'};
 const {data:i,error:readError}=await supabase.from('iscrizioni_corsi').select('id,stato,riserva_autorizzata_il').eq('id',iscrizione_id).eq('edizione_id',edizione_id).maybeSingle();
 if(readError||!i||!['in_attesa','iscritto'].includes(i.stato)||i.stato==='in_attesa'&&!i.riserva_autorizzata_il)return {error:'Iscrizione non disponibile per la verifica.'};
 const row={iscrizione_id,ingresso_tardivo:form.get('ingresso_tardivo')==='on',esito_finale:form.get('esito_finale')==='on'};
 if(i.stato==='in_attesa'&&row.esito_finale)return {error:'La verifica finale richiede un’iscrizione confermata.'};
 const {error}=expected?await supabase.from('approvazioni_didattiche_riserva').update(row).eq('iscrizione_id',iscrizione_id).eq('approvata_il',expected).select('iscrizione_id').single():await supabase.from('approvazioni_didattiche_riserva').insert(row);
 if(error)return {error:'Verifica non salvata. È riservata al responsabile del corso e soggetta ai vincoli di concorrenza.'};
 revalidatePath('/istruttore');revalidatePath('/gestionale/corsi/'+edizione_id);revalidatePath('/area-personale/corsi');
 redirect('/istruttore?'+new URLSearchParams({tab:'allievi',edizione:edizione_id,msg:'riserva_salvata'}));
}
