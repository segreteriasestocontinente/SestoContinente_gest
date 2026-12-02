import {verifiedStatuto} from '@/lib/statuto-public';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request){
 const version=new URL(request.url).searchParams.get('versione')??'';
 const bytes=await verifiedStatuto(version);
 if(!bytes)return new Response('Statuto non disponibile per il download. Contatta la segreteria.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
 return new Response(bytes,{headers:{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="Statuto-Sesto-Continente.pdf"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
