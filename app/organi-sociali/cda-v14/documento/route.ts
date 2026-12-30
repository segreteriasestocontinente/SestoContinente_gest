import {cdaClient,UUID} from '@/lib/cda-beta';
import {buildAgendaModel,buildCdaModel,renderCdaPdf,renderCdaDocx} from '@/lib/cda-beta-docs';
export const dynamic='force-dynamic';export const runtime='nodejs';
export async function GET(request:Request){
 const u=new URL(request.url),id=u.searchParams.get('id'),format=u.searchParams.get('formato');
 if(!id||!UUID.test(id)||(format!=='pdf'&&format!=='docx'))return new Response('Richiesta non valida',{status:400});
 const call=await cdaClient();
 try{
  const agenda=u.searchParams.get('tipo')==='agenda';
  const source=await call(agenda?'fonte_agenda':'fonte',{id}),m=agenda?buildAgendaModel(source):buildCdaModel(source,{kind:'bozza'});
  const data=format==='pdf'?await renderCdaPdf(m):renderCdaDocx(m);
  return new Response(new Uint8Array(data),{headers:{'Content-Type':format==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','Content-Disposition':(format==='pdf'&&u.searchParams.get('inline')==='1'?'inline':'attachment')+'; filename="CDA-'+(agenda?'agenda-preparatoria':'bozza')+'.'+format+'"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
 }catch{return new Response('Documento non disponibile o non autorizzato',{status:403,headers:{'Cache-Control':'no-store'}})}
}
