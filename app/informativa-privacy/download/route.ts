import {readPrivacy} from '@/lib/legal-documents';
import type {NextRequest} from 'next/server';

export const dynamic='force-dynamic';
export async function GET(request:NextRequest){
 const version=request.nextUrl.searchParams.get('versione');
 if(!version)return new Response(null,{status:404});
 const document=await readPrivacy(version).catch(()=>null);
 if(!document)return new Response(null,{status:404});
 return new Response(`${document.title}\nASD Subacquea Sesto Continente · Versione ${document.version}\n\n${document.body}\n`,{
  headers:{'Content-Type':'text/plain; charset=utf-8','Content-Disposition':`attachment; filename="informativa-privacy-${document.version}.txt"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'},
 });
}
