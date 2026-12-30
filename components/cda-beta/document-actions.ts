'use server';
import {generateVersion,sign,size} from '@/lib/cda-generate';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {cdaDocumentClient,ROOT,PERSONAL,UUID,str} from '@/lib/cda-beta';
import {buildCdaModel,renderCdaPdf,modelHash,hash} from '@/lib/cda-beta-docs';
const field=(f:FormData,k:string,max=500)=>{const v=f.get(k);if(v==null)return '';if(typeof v!=='string'||v.length>max)throw new Error('Campo non valido');return v.trim()};
const uid=(f:FormData,k:string)=>{const v=field(f,k,36);if(!UUID.test(v))throw new Error('ID non valido');return v};
const sha=(v:unknown)=>{if(typeof v!=='string'||!(/^[a-f0-9]{64}$/).test(v))throw new Error('Impronta non valida');return v};
export async function documentAction(f:FormData){
 const call=await cdaDocumentClient();let dest=ROOT+'?tab=sedute';let ok=false;
 try{
  const op=field(f,'op',30),id=uid(f,'id');
  const personal=field(f,'origine',20)==='personale';
  if(op==='conferma'){
   dest=(personal?PERSONAL:ROOT)+'?tab=conferme';
   if(f.get('accetto')!=='1')throw new Error('Conferma esplicita necessaria');
   await call('conferma',{id,sha256:sha(field(f,'sha256',64)),accetto:true});
  }else{
   const sid=uid(f,'seduta_id');dest=ROOT+'?tab=sedute&id='+sid;
   if(op==='genera'){
    await generateVersion(sid,id,field(f,'precedente_id',36),field(f,'nota',2000));
   }else if(op==='prepara_copia'){
    const mode=field(f,'modalita',20);if(mode!=='integrale'&&mode!=='oscurata')throw new Error('Modalità non valida');
    const redacted=mode==='oscurata',reason=field(f,'motivo',500);if(redacted?!reason:Boolean(reason))throw new Error('Motivo non valido');
    const v=await call('fonte_versione',{id});
    if(str(v,'seduta_id')!==sid||v.stato!=='verificata_lab'||typeof v.versione!=='number')throw new Error('Versione non valida');
    if(!redacted&&modelHash(v.fonte)!==modelHash({schema:'cda-v14-doc-source-1'}))throw new Error('Oscuramenti anagrafici obbligatori');
    const o=await call('leggi_originale',{id,formato:'pdf'}),originalHash=sha(o.sha256);
    if(typeof o.bytes!=='string')throw new Error('Originale assente');
    const original=size(Buffer.from(o.bytes,'base64'));
    if(hash(original)!==originalHash)throw new Error('Originale alterato');
    const sourceHash=sha(v.fonte_sha256);
    const copy=redacted?size(await renderCdaPdf(buildCdaModel(v.fonte,{kind:'copia',version:v.versione,sourceHash,originalHash,redacted:true,reason,rendererHash:modelHash(v.fonte,v.modello_sha256)}))):original;
    const proof=sign(['cda-beta-copy-v1',id,sourceHash,originalHash,hash(copy),String(redacted),hash(reason)]);
    await call('salva_copia',{id,pdf:copy.toString('base64'),oscurata:redacted,motivo:redacted?reason:null,proof});
   }else if(op==='pubblica'){
    if(f.get('accetto')!=='1')throw new Error('Pubblicazione esplicita necessaria');
    await call('pubblica',{id,sha256:sha(field(f,'sha256',64)),accetto:true});
   }else throw new Error('Operazione non prevista');
  }
  ok=true;
 }catch{/* Non mostrare al client chiavi, contenuti o dettagli del database. */}
 revalidatePath(ROOT);revalidatePath(PERSONAL);
 redirect(dest+'&msg='+(ok?'ok':'errore'));
}
