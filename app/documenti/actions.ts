'use server';
import {archiveUploadLimit,checkDocumentDestination} from '@/lib/document-ui';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {requireUser} from '@/lib/security';
import {validPaymentDate} from '@/lib/payment-tools';
import {createHash} from 'node:crypto';
import {createAuthAdmin} from '@/lib/supabase/admin';
const mimeToExt:Record<string,string>={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
const uuid=/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i;
function realMime(file:Buffer,mime:string){
 if(mime==='application/pdf')return file.subarray(0,5).toString()==='%PDF-';
 if(mime==='image/jpeg')return file[0]===0xff&&file[1]===0xd8&&file[2]===0xff;
 if(mime==='image/png')return file.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
 if(mime==='image/webp')return file.subarray(0,4).toString()==='RIFF'&&file.subarray(8,12).toString()==='WEBP';
 return false;
}
export async function uploadDocument(form:FormData){
 const {supabase,user}=await requireUser();
 const {data:roles,error:roleError}=await supabase.from('ruoli_utente').select('ruolo').eq('utente_id',user.id);
 if(roleError)return {error:'Autorizzazioni non verificabili.'};
 const isStaff=roles?.some(x=>['amministratore','segreteria'].includes(x.ruolo))??false;
 const isAdmin=roles?.some(x=>x.ruolo==='amministratore')??false;
 const file=form.get('file');
 if(!(file instanceof File)||file.size<=0||file.size>archiveUploadLimit||!mimeToExt[file.type])return {error:'Seleziona un file PDF o immagine valido, massimo 3 MB per questo modulo.',field:'file'};
 const buffer=Buffer.from(await file.arrayBuffer());
 if(!realMime(buffer,file.type))return {error:'Il contenuto del file non corrisponde al formato selezionato.',field:'file'};
 const nome=String(form.get('nome')||file.name).trim().slice(0,150);
 const categoria=String(form.get('categoria')||'Altro').trim().slice(0,80);
 if(categoria.toLocaleLowerCase('it-IT')==='certificato medico')return {field:'categoria',error:'Per i certificati medici usa il caricamento dedicato nell’area personale.'};
 const ambito=isStaff?String(form.get('ambito')||'associazione'):'personale';
 const visibilita=isStaff?String(form.get('visibilita')||'staff'):'proprietario';
 const utente=isStaff?String(form.get('utente_id')||'').trim():user.id;
 const persona=isStaff?String(form.get('persona_id')||'').trim():'';
 const edizione=isStaff?String(form.get('edizione_id')||'').trim():'';
 const versione=isStaff?String(form.get('programma_versione_id')||'').trim():'';
 const conservazione=String(form.get('scadenza_conservazione')||'').trim();
 if(!checkDocumentDestination({ambito,visibilita,utente,persona,edizione,versione,isAdmin}))return {error:'Controlla destinazione, visibilità e collegamenti. Per documenti sanitari usa la procedura certificati.'};
 if(!nome||!categoria||!['associazione','personale','didattica','amministrativo'].includes(ambito)||
 !['staff','proprietario','soci','istruttori'].includes(visibilita)||
 (ambito==='personale'&&(!utente||!['staff','proprietario'].includes(visibilita)))||
 (utente&&!uuid.test(utente))||(persona&&!uuid.test(persona))||(edizione&&!uuid.test(edizione))||(versione&&!uuid.test(versione))||
 (conservazione&&!validPaymentDate(conservazione)))return {error:'Controlla ambito, visibilità e collegamenti del documento.'};
 if(isStaff&&ambito==='personale'&&persona){
  const {data:relation,error:relationError}=await supabase.from('collegamenti_persone').select('utente_id').eq('utente_id',utente).eq('persona_id',persona).limit(1);
  if(relationError||!relation?.length)return {field:'utente_id',error:'L’account scelto non risulta collegato alla persona. Verifica gli intestatari.'};
 }
 // Stable only for identical bytes and the same uploader/destination/metadata.
 const fingerprint=createHash('sha256').update(JSON.stringify(['archive-v1',user.id,nome,categoria,ambito,visibilita,utente,persona,edizione,versione,conservazione,file.type])).update(buffer).digest('hex');
 // This scoped content key is independent of the uploading account; it
 // does not change the Storage path or access permissions.
 const contentKey=createHash('sha256').update(JSON.stringify(['archive-scope-v2',ambito,visibilita,utente.toLowerCase(),persona.toLowerCase(),edizione.toLowerCase(),versione.toLowerCase()])).update(buffer).digest('hex');
 const path=`${user.id}/${fingerprint}.${mimeToExt[file.type]}`;
 const server=createAuthAdmin();
 if(!server)return {error:'Archivio non disponibile. Contatta la segreteria.'};
 const {data:documentId,error}=await server.rpc('riserva_documento_verificato_p0',{p_attore:user.id,p_dati:{nome,categoria,ambito,visibilita,
  utente_id:utente||null,persona_id:persona||null,edizione_id:edizione||null,programma_versione_id:versione||null,
  percorso_storage:path,impronta_invii_p0:contentKey,mime:file.type,dimensione_bytes:file.size,caricato_da:user.id,scadenza_conservazione:conservazione||null}});
 if(error?.code==='23505')return {error:'Invio identico già registrato o in corso. Controlla l’archivio prima di ripetere il caricamento.'};
 if(error||!documentId)return {error:'Caricamento non completato. Verifica il file e i permessi.'};
 const uploaded=await server.storage.from('sesto-documenti').upload(path,buffer,{contentType:file.type,upsert:false});
 if(uploaded.error){
  // La RPC elimina il metadata solo se l'oggetto non esiste. Non presumere
  // che una risposta interrotta significhi che il provider non abbia salvato.
  await supabase.rpc('annulla_upload_documento',{p_id:documentId});
  revalidatePath('/documenti');return {error:'Caricamento non confermato. Controlla l’archivio prima di ripetere l’invio.'};
 }
 revalidatePath('/documenti');redirect('/documenti?msg=ok');
}
export async function deleteDocument(form:FormData){
 const {supabase,user}=await requireUser();
 const {data:role}=await supabase.from('ruoli_utente').select('ruolo').eq('utente_id',user.id).eq('ruolo','amministratore').maybeSingle();
 if(!role)redirect('/documenti?msg=permessi');
 if(form.get('conferma')!=='on')redirect('/documenti?msg=conferma');
 const id=String(form.get('id')??'');
 if(!/^[0-9a-f-]{36}$/i.test(id))redirect('/documenti?msg=errore');
 const [{data:doc,error:docError},{count:linked,error:linkError}]=await Promise.all([
  supabase.from('gest_elenco_documenti').select('percorso_storage').eq('id',id).maybeSingle(),
  supabase.from('certificati_medici').select('*',{head:true,count:'exact'}).eq('documento_id',id)
 ]);
 if(docError||linkError||!doc||linked)redirect('/documenti?msg=collegato');
 const {data:deleted,error}=await supabase.from('documenti').delete().eq('id',id).select('id').maybeSingle();
 if(error||!deleted)redirect('/documenti?msg=collegato');
 const {error:storageError}=await supabase.storage.from('sesto-documenti').remove([doc.percorso_storage]);
 if(storageError){revalidatePath('/documenti');redirect('/documenti?msg=storage_residuo');}
 revalidatePath('/documenti');redirect('/documenti?msg=eliminato');
}

export async function editDocumentMetadata(form:FormData){
 const {supabase,user}=await requireUser();
 const {data:role}=await supabase.from('ruoli_utente').select('ruolo').eq('utente_id',user.id).eq('ruolo','amministratore').maybeSingle();
 if(!role)redirect('/documenti?msg=permessi');
 const id=String(form.get('id')??''),nome=String(form.get('nome')??'').trim(),categoria=String(form.get('categoria')??'').trim();
 if(!uuid.test(id)||!nome||nome.length>150||!categoria||categoria.length>80)return {error:'Controlla nome e categoria del documento.'};
 if(categoria.toLocaleLowerCase('it-IT')==='certificato medico')return {field:'categoria',error:'Per registrare un certificato medico usa il caricamento dedicato nell’area personale.'};
 const {data:ordinary,error:ordinaryError}=await supabase.from('gest_elenco_documenti').select('id').eq('id',id).maybeSingle();
 if(ordinaryError||!ordinary)return {error:'Documento non disponibile nell’archivio generale.'};
 const {data,error}=await supabase.from('documenti').update({nome,categoria}).eq('id',id).select('id').maybeSingle();
 if(error||!data)return {error:'Modifiche non salvate. Verifica i dati e le autorizzazioni.'};
 revalidatePath('/documenti');revalidatePath('/area-soci');redirect('/documenti?msg=modificato');
}
