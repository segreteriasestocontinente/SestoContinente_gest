import 'server-only';
import {createAuthAdmin} from '@/lib/supabase/admin';
import {seedPrivacy} from '@/lib/legal-seed';
import type {applicationLegalConfig} from '@/lib/application-config';
import type {informativaRegistrazione} from '@/lib/registrazione';
import {randomUUID} from 'node:crypto';
const bucket='sesto-informative-legali',prefix='privacy/';
export type PrivacyDocument={version:string;title:string;body:string};
const validVersion=(v:string)=>v===seedPrivacy.version||/^\d{17}-[a-f0-9]{8}$/.test(v);
function decode(raw:string,version:string):PrivacyDocument{
 const p=JSON.parse(raw);
 if(p.version!==version||typeof p.title!=='string'||typeof p.body!=='string'||p.title.length<3||p.title.length>160||p.body.length<200||p.body.length>40000)throw Error('Documento non valido');
 return {version,title:p.title,body:p.body};
}
async function archive(){
 const admin=createAuthAdmin();if(!admin)throw Error('Archivio non disponibile');
 const info=await admin.storage.getBucket(bucket);
 if(info.error){
  if(/not found|does not exist/i.test(info.error.message))return {admin,exists:false};
  throw info.error;
 }
 if(info.data.public)throw Error('Archivio non privato');
 return {admin,exists:true};
}
export async function privacyVersions(){
 const {admin,exists}=await archive();if(!exists)return [seedPrivacy.version];
 const all:string[]=[];
 for(let offset=0;;offset+=100){
  const {data,error}=await admin.storage.from(bucket).list('privacy',{limit:100,offset,sortBy:{column:'name',order:'desc'}});
  if(error)throw error;
  for(const item of data??[]){const version=item.name.replace(/\.json$/,'');if(item.name.endsWith('.json')&&validVersion(version)&&version!==seedPrivacy.version)all.push(version);}
  if((data??[]).length<100)break;
 }
 return [...all,seedPrivacy.version];
}
export async function readPrivacy(version?:string):Promise<PrivacyDocument|null>{
 if(version&&!validVersion(version))return null;
 if(version===seedPrivacy.version)return seedPrivacy;
 const current=version??(await privacyVersions())[0];
 if(current===seedPrivacy.version)return seedPrivacy;
 const {admin,exists}=await archive();if(!exists)return null;
 const {data,error}=await admin.storage.from(bucket).download(prefix+current+'.json');
 if(error||!data)return null;
 return decode(await data.text(),current);
}
export function privacyHref(version:string){return '/informativa-privacy?versione='+encodeURIComponent(version);}
export async function managedLegal(base:ReturnType<typeof applicationLegalConfig>){
 if(base.testMode)return base;
 try{const p=await readPrivacy();if(!p)throw Error();return {...base,privacyVersion:p.version,privacyUrl:privacyHref(p.version),configured:Boolean(base.statutoUrl)};}
 catch{return {...base,configured:false,privacyVersion:'',privacyUrl:''};}
}
export async function managedRegistration(base:ReturnType<typeof informativaRegistrazione>){
 if(base.test)return base;
 try{const p=await readPrivacy();if(!p)throw Error();return {test:false,url:privacyHref(p.version),versione:p.version};}
 catch{return {test:false,url:'',versione:''};}
}
// Only the guarded administrator server action may call this function. Append only.
export async function publishPrivacy(title:string,body:string,expected:string){
 const current=await readPrivacy();if(!current||current.version!==expected)throw Error('Versione corrente cambiata. Ricarica la pagina.');
 if(title===current.title&&body===current.body)throw Error('Nessuna modifica da pubblicare.');
 const {admin,exists}=await archive();
 if(!exists){const created=await admin.storage.createBucket(bucket,{public:false,fileSizeLimit:200000,allowedMimeTypes:['application/json']});if(created.error)throw created.error;}
 const version=new Date().toISOString().replace(/\D/g,'')+'-'+randomUUID().slice(0,8);
 const doc=decode(JSON.stringify({version,title,body}),version);
 const {error}=await admin.storage.from(bucket).upload(prefix+version+'.json',JSON.stringify(doc),{contentType:'application/json',upsert:false});
 if(error)throw error;return version;
}
