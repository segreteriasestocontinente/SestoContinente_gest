'use server';
import {createHash} from 'node:crypto';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {requireStaff} from '@/lib/security';
import {createAuthAdmin} from '@/lib/supabase/admin';

const UUID=/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i;
const CODE=/^[A-Z0-9][A-Z0-9_-]{0,19}$/;
const MAX_FILE=3145728;
function text(form:FormData,key:string){return String(form.get(key)??'').trim();}
function validSource(value:string){
 try{const url=new URL(value);return url.protocol==='https:'&&Boolean(url.hostname)&&!url.username&&!url.password;}catch{return false;}
}

export async function uploadCourseModel(form:FormData){
 const {user}=await requireStaff();
 const modelloId=text(form,'modello_id'),codice=text(form,'codice').toUpperCase(),titolo=text(form,'titolo'),tipo=text(form,'tipo');
 const livelloText=text(form,'livello'),livello=livelloText?Number(livelloText):null;
 const expectedText=modelloId?text(form,'versione_attesa'):'0',expected=Number(expectedText);
 const fonteNome=text(form,'fonte_nome'),fonteUrl=text(form,'fonte_url');
 if(form.get('conferma_fonte')!=='on')return {field:'conferma_fonte',error:'Conferma di avere verificato provenienza e corrispondenza con la fonte.'};
 if(modelloId&&!UUID.test(modelloId))return {field:'modello_id',error:'Modello non valido. Ricarica la pagina.'};
 if(!/^\d+$/.test(expectedText)||!Number.isSafeInteger(expected)||expected<0||expected>(modelloId?1000000:0))return {error:'Versione del modello non valida. Ricarica la pagina.'};
 if(!modelloId&&(!CODE.test(codice)||titolo.length<2||titolo.length>150))return {field:'codice',error:'Inserisci codice e titolo validi; il codice usa lettere maiuscole, numeri, trattini o underscore.'};
 if(!modelloId&&(!['ARA','APNEA','NUOTO_LIBERO'].includes(tipo)||(tipo==='ARA'&&livello===null)))return {field:'tipo',error:'Seleziona la disciplina e, per ARA, il livello.'};
 if(livello!==null&&(!Number.isInteger(livello)||livello<1||livello>5))return {field:'livello',error:'Il livello deve essere un intero fra 1 e 5.'};
 if(fonteNome.length<2||fonteNome.length>120)return {field:'fonte_nome',error:'Indica la denominazione della fonte, da 2 a 120 caratteri.'};
 if(fonteUrl.length>500||!validSource(fonteUrl))return {field:'fonte_url',error:'Indica un URL HTTPS valido, senza credenziali incorporate.'};
 const file=form.get('file');
 if(!(file instanceof File)||file.size<=0||file.size>MAX_FILE||file.type!=='application/pdf')return {field:'file',error:'Seleziona un PDF di massimo 3 MB.'};
 const buffer=Buffer.from(await file.arrayBuffer());
 if(buffer.subarray(0,5).toString()!=='%PDF-')return {field:'file',error:'Il contenuto del file non è un PDF valido.'};
 const sha256=createHash('sha256').update(buffer).digest('hex');
 const fingerprint=createHash('sha256').update(JSON.stringify(['modello-corso-v1',user.id,modelloId||codice,expected])).update(buffer).digest('hex');
 const path=`${user.id}/${fingerprint}.pdf`;
 const server=createAuthAdmin();
 if(!server)return {error:'Archivio non disponibile. Contatta l’amministratore.'};
 const {data:versionId,error}=await server.rpc('riserva_versione_modello_corso_p0',{
  p_attore:user.id,p_modello_id:modelloId||null,p_codice:modelloId?null:codice,p_titolo:modelloId?null:titolo,
  p_tipo:modelloId?null:tipo,p_livello:modelloId?null:livello,p_versione_attesa:expected,
  p_fonte_nome:fonteNome,p_fonte_url:fonteUrl,p_sha256:sha256,
  p_documento:{percorso_storage:path,impronta_invii_p0:fingerprint,mime:file.type,dimensione_bytes:file.size,caricato_da:user.id}
 });
 if(error?.code==='P4001')return {error:'Il modello è cambiato nel frattempo. Ricarica la pagina prima di caricare una nuova versione.'};
 if(error?.code==='23505')return {field:'file',error:'Codice, versione o contenuto già presente. Controlla lo storico prima di ripetere il caricamento.'};
 if(error?.code==='42501')return {error:'Non hai i permessi per aggiornare questo archivio.'};
 if(error||!versionId)return {error:'Versione non registrata. Verifica i dati e riprova senza creare duplicati.'};
 const uploaded=await server.storage.from('sesto-documenti').upload(path,buffer,{contentType:file.type,upsert:false});
 if(uploaded.error){
  await server.rpc('annulla_versione_modello_corso_p0',{p_attore:user.id,p_versione:versionId});
  revalidatePath('/gestionale/modelli-corsi');
  return {error:'Caricamento non confermato. Controlla l’archivio prima di ripetere l’invio.'};
 }
 revalidatePath('/gestionale/modelli-corsi');
 redirect('/gestionale/modelli-corsi?msg=salvato');
}
