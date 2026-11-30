'use server';
import {revalidatePath} from 'next/cache';
import {createHash,randomUUID} from 'node:crypto';
import {createAuthAdmin} from '@/lib/supabase/admin';
import {requireUser} from '@/lib/security';
import {UUID_RE,isCalendarDate,todayRome} from '@/lib/course-tools';
import {certificatoAmmesso,tipoCertificato} from '@/lib/file-certificato';
import {medicalUploadReady} from '@/lib/medical-upload-recovery';

async function contesto(persona:string){
 const {supabase,user}=await requireUser();
 if(!UUID_RE.test(persona))return null;
 const [{data:owner},{data:staff}]=await Promise.all([supabase.rpc('owns_person',{p_persona:persona}),supabase.rpc('is_staff')]);
 const server=createAuthAdmin();
 const storage=server?.storage.from('sesto-documenti');
 return server&&storage&&(owner===true||staff===true)?{supabase,user,storage,server}:null;
}
export async function preparaCaricamento(persona:string,nome:string,mime:string,size:number){
 const ctx=await contesto(persona);
 const ext=tipoCertificato(nome,mime,size);if(!ctx||!ext)return null;
 const path=`${ctx.user.id}/transito/${randomUUID()}.${ext}`;
 const {data,error}=await ctx.storage.createSignedUploadUrl(path,{upsert:false});
 return error||!data?null:{path,token:data.token};
}
export async function caricaCertificato(form:FormData){
 const persona=String(form.get('persona_id')??''),ctx=await contesto(persona);
 if(!ctx)return {error:'Archivio non disponibile o persona non autorizzata.'};
 const {supabase,user,storage,server}=ctx;
 const dal=String(form.get('rilasciato_il')??''),al=String(form.get('scade_il')??'');
 if(!isCalendarDate(dal)||!isCalendarDate(al)||al<dal||dal>todayRome())return {error:'Controlla data di rilascio e scadenza.'};
 let file=form.get('file');
 const staged=String(form.get('transito')??'');
 if(staged){
  const parts=staged.split('/');
  if(parts.length!==3||parts[0]!==user.id||parts[1]!=='transito'||!/^[a-f0-9-]{36}\.(jpg|pdf)$/.test(parts[2]))return {error:'File non disponibile.'};
  const {data}=await storage.download(staged);if(!data)return {error:'File non disponibile.'};
  file=new File([data],parts[2],{type:data.type});
 }
 if(!(file instanceof File))return {error:'Seleziona il certificato.'};
 const ext=tipoCertificato(file.name,file.type,file.size);
 if(!ext)return {error:'Carica un JPG/JPEG o un PDF di massimo 10 MB.'};
 const bytes=Buffer.from(await file.arrayBuffer());if(!certificatoAmmesso(bytes,ext))return {error:'Il contenuto del file non corrisponde al formato selezionato.'};
 // Repeated finalization of identical bytes and metadata must not create
 // another document. The database path unique index decides concurrent races.
 const fingerprint=createHash('sha256').update(JSON.stringify(['medical-v1',user.id,persona,dal,al,ext])).update(bytes).digest('hex');
 const contentKey=createHash('sha256').update(JSON.stringify(['medical-person-v2',persona.toLowerCase()])).update(bytes).digest('hex');
 const path=`${user.id}/certificati/${fingerprint}.${ext}`;
 const payload={
  nome:'Certificato medico '+dal,categoria:'Certificato medico',ambito:'personale',visibilita:'proprietario',
  utente_id:user.id,persona_id:persona,percorso_storage:path,impronta_invii_p0:contentKey,mime:file.type,dimensione_bytes:file.size,caricato_da:user.id
 };
 const {data,error}=await server.rpc('riserva_documento_verificato_p0',{p_attore:user.id,p_dati:payload});
 let documentId=data;
 if(error?.code==='23505'){
  const resumed=await server.rpc('riprendi_certificato_p321',{p_attore:user.id,p_dati:payload});
  if(resumed.error||!resumed.data)return {error:'Invio identico già registrato o in corso. Controlla il certificato nell’area personale.'};
  documentId=resumed.data;
 }else if(error||!documentId)return {error:'Impossibile registrare il documento. Ripeti lo stesso invio.'};
 if(!documentId)return {error:'Documento non disponibile.'};
 const ready=await medicalUploadReady(bytes,()=>storage.upload(path,bytes,{contentType:file.type,upsert:false}),()=>storage.download(path));
 if(!ready)return {error:'Caricamento da verificare. Ripeti lo stesso invio con lo stesso file e le stesse date.'};
 const result=await supabase.rpc('registra_certificato_personale',{p_persona:persona,p_documento:documentId,p_rilasciato:dal,p_scade:al});
 if(result.error||!result.data){
  // Confirm a lost response only against the exact finalized metadata.
  const linked=await supabase.from('certificati_medici').select('id').eq('documento_id',documentId).eq('persona_id',persona).eq('rilasciato_il',dal).eq('scade_il',al).maybeSingle();
  if(linked.error||!linked.data)return {error:'Registrazione da verificare. Ripeti lo stesso invio; non verrà creato un duplicato.'};
 }
 if(staged){await storage.remove([staged]).catch(()=>undefined);}
 revalidatePath('/gestionale/moduli/certificati');revalidatePath('/area-personale');return {error:null};
}
