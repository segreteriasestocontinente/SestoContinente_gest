import {NextResponse} from 'next/server';
import {requireStaff} from '@/lib/security';

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 const {supabase}=await requireStaff();const {id}=await params;
 if(!/^[0-9a-f-]{36}$/i.test(id))return new Response('Versione non trovata',{status:404});
 const {data:version,error}=await supabase.from('versioni_modelli_corsi').select('id,documenti!inner(percorso_storage,mime)').eq('id',id).maybeSingle();
 if(error||!version)return new Response('Versione non trovata o non autorizzata',{status:404,headers:{'Cache-Control':'private, no-store'}});
 const relation=version.documenti as unknown as {percorso_storage:string;mime:string}|{percorso_storage:string;mime:string}[];
 const doc=Array.isArray(relation)?relation[0]:relation;
 if(!doc||doc.mime!=='application/pdf')return new Response('File non disponibile',{status:404,headers:{'Cache-Control':'private, no-store'}});
 const download=new URL(request.url).searchParams.get('download')==='1';
 const {data,error:signError}=await supabase.storage.from('sesto-documenti').createSignedUrl(doc.percorso_storage,60,download?{download:true}:undefined);
 if(signError||!data?.signedUrl)return new Response('File non disponibile',{status:404,headers:{'Cache-Control':'private, no-store'}});
 return NextResponse.redirect(data.signedUrl,{headers:{'Cache-Control':'private, no-store'}});
}
