import {NextResponse} from 'next/server';
import {requireUser} from '@/lib/security';
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
 const {supabase}=await requireUser();
 const download=new URL(_request.url).searchParams.get('download')==='1';
 const {id}=await params;
 if(!/^[0-9a-f-]{36}$/i.test(id))return new Response('Documento non trovato',{status:404});
 const {data:doc,error}=await supabase.from('gest_elenco_documenti').select('percorso_storage,mime').eq('id',id).maybeSingle();
 if(error||!doc)return new Response('Documento non trovato o non autorizzato',{status:404});
 const {data:medico,error:tipoError}=await supabase.rpc('documento_sanitario',{p_id:id});
 if(tipoError||typeof medico!=='boolean')return new Response('File non disponibile',{status:503,headers:{'Cache-Control':'private, no-store'}});
 // The general endpoint must not serve or sign reserved medical paths.
 if(medico||['certificati','transito'].includes(doc.percorso_storage.split('/')[1]??''))return new Response('Documento non trovato',{status:404,headers:{'Cache-Control':'private, no-store'}});
 const {data,error:signError}=await supabase.storage.from('sesto-documenti').createSignedUrl(doc.percorso_storage,60,download?{download:true}:undefined);
 if(signError||!data?.signedUrl)return new Response('File non disponibile',{status:404});
 return NextResponse.redirect(data.signedUrl,{headers:{'Cache-Control':'private, no-store'}});
}
