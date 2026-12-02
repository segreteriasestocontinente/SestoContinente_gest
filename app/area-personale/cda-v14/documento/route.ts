import {cdaDocumentClient,UUID} from '@/lib/cda-beta';
import {hash} from '@/lib/cda-beta-docs';
export const dynamic='force-dynamic';export const runtime='nodejs';
export async function GET(request:Request){
 const u=new URL(request.url),id=u.searchParams.get('id'),tipo=u.searchParams.get('tipo'),formato=u.searchParams.get('formato')??'pdf';
 if(!id||!UUID.test(id)||!tipo||!['originale','copia','preparata'].includes(tipo)||!['pdf','docx'].includes(formato)||(tipo!=='originale'&&formato!=='pdf'))return new Response('Richiesta non valida',{status:400});
 const call=await cdaDocumentClient();
 try{
  const r=await call(tipo==='originale'?'leggi_originale':tipo==='preparata'?'leggi_copia_preparata':'leggi_copia',{id,formato});
  if(typeof r.bytes!=='string'||typeof r.sha256!=='string'||r.formato!==formato)throw new Error('File non disponibile');
  const b=Buffer.from(r.bytes,'base64');if(b.length<1||b.length>1048576||hash(b)!==r.sha256)throw new Error('Impronta non valida');
  return new Response(new Uint8Array(b),{headers:{'Content-Type':formato==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','Content-Disposition':'attachment; filename="CDA-'+tipo+'.'+formato+'"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
 }catch{return new Response('Documento non disponibile o non autorizzato',{status:403,headers:{'Cache-Control':'no-store'}})}
}
