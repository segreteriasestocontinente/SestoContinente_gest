import {createAuthAdmin} from '@/lib/supabase/admin';
import {requireUser} from '@/lib/security';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"sandbox"};
const missing=()=>new Response('Certificato non trovato o non autorizzato',{status:404,headers});
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 const {supabase}=await requireUser();
 const {id}=await params;
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return missing();
 // Original authenticated RLS and the two authoritative medical checks.
 // No instructor file entitlement is introduced by this endpoint.
 const {data:doc,error}=await supabase.from('documenti').select('percorso_storage,mime').eq('id',id).maybeSingle();
 if(error||!doc)return missing();
 const [classified,authorized]=await Promise.all([supabase.rpc('documento_sanitario',{p_id:id}),supabase.rpc('legge_certificato',{p_id:id})]);
 if(classified.error||authorized.error||classified.data!==true||authorized.data!==true)return missing();
 const admin=createAuthAdmin();if(!admin)return new Response('Archivio non disponibile',{status:503,headers});
 const {data:file,error:readError}=await admin.storage.from('sesto-documenti').download(doc.percorso_storage);
 if(readError||!file)return missing();
 const download=new URL(request.url).searchParams.get('download')==='1';
 return new Response(file.stream(),{headers:{...headers,'Content-Type':doc.mime,'Content-Disposition':download?'attachment':'inline'}});
}
