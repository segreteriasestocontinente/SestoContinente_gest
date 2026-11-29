import {loginAction} from '@/app/actions';

// A plain same-origin POST avoids the Server Action cookie mutation triggering
// an RSC rerender/redirect concurrently with the intentional full navigation.
export async function POST(request:Request){
 const respond=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
 const origin=request.headers.get('origin');
 const host=request.headers.get('host')??new URL(request.url).host;
 try{
  if(!origin)throw Error('missing origin');
  const source=new URL(origin);
  const local=['localhost','127.0.0.1','[::1]'].includes(source.hostname);
  if(source.host.toLowerCase()!==host.toLowerCase()||(source.protocol!=='https:'&&!(local&&source.protocol==='http:'))||
    (request.headers.has('sec-fetch-site')&&request.headers.get('sec-fetch-site')!=='same-origin'))throw Error('origin mismatch');
 }catch{return respond({error:'Richiesta di accesso non autorizzata.'},403);}
 try{
  const form=await request.formData();
  if(typeof form.get('email')!=='string'||typeof form.get('password')!=='string')return respond({error:'Controlla email e password.'},400);
  const result=await loginAction(form);
  return respond(result);
 }catch{return respond({error:'Accesso temporaneamente non disponibile. Riprova.'},503);}
}
