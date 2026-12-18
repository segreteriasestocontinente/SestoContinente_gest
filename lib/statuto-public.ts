import {createHash} from 'node:crypto';
import {applicationLegalConfig} from './application-config';
type Env=Record<string,string|undefined>;
const maxBytes=20*1024*1024;
// Il server pubblico dell'associazione può trasmettere lentamente il PDF;
// il limite resta finito e si aggiunge ai controlli su dimensione, hash e redirect.
const fetchTimeoutMs=120*1000;
const hashPattern=/^[a-f0-9]{64}$/i;
// Only the approved association website's statute PDF directory is eligible.
// No caller-controlled URL, credentials, query, redirect or private storage access.
export function officialStatutoUrl(value:string):string|null{
 try{
  const u=new URL(value);
  if(u.origin!=='https://www.sestocontinente.it'||u.username||u.password||u.search||u.hash||!/^\/wp-content\/uploads\/\d{4}\/\d{2}\/statuto[_-][a-z0-9_-]+\.pdf$/i.test(u.pathname))return null;
  return u.href;
 }catch{return null;}
}
export function publicStatuto(env:Env=process.env){
 if(env.SESTO_TEST_MODE?.trim().toLowerCase()==='true')return {url:'',version:'',downloadUrl:''};
 const cfg=applicationLegalConfig('',env),url=officialStatutoUrl(cfg.statutoUrl)??'',version=cfg.statutoVersion;
 const pin=env.STATUTO_SHA256?.trim()??'';
 return {url,version:url?version:'',downloadUrl:url&&hashPattern.test(pin)?'/statuto/download?versione='+encodeURIComponent(version):''};
}
export async function verifiedStatuto(version:string,env:Env=process.env,fetcher:typeof fetch=fetch):Promise<ArrayBuffer|null>{
 const cfg=publicStatuto(env),pin=env.STATUTO_SHA256?.trim().toLowerCase()??'';
 if(!cfg.downloadUrl||version!==cfg.version)return null;
 try{
  const response=await fetcher(cfg.url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(fetchTimeoutMs),headers:{Accept:'application/pdf'}});
  if(!response.ok||!response.body||response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/pdf')return null;
  const length=response.headers.get('content-length');
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>maxBytes))return null;
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let total=0;
  try{
   for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>maxBytes){await reader.cancel();return null;}chunks.push(value);}
  }finally{reader.releaseLock();}
  const bytes=new Uint8Array(total);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  if(total<5||String.fromCharCode(...bytes.subarray(0,5))!=='%PDF-'||createHash('sha256').update(bytes).digest('hex')!==pin)return null;
  return bytes.buffer;
 }catch{return null;}
}
