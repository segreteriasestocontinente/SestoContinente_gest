import {readPrivacy} from '@/lib/legal-documents';
import {notFound} from 'next/navigation';
export const dynamic='force-dynamic';
export default async function Page({searchParams}:{searchParams:Promise<{versione?:string}>}){
 const {versione}=await searchParams;
 if(versione!==undefined&&typeof versione!=='string')notFound();
 const doc=await readPrivacy(versione).catch(()=>null);
 if(!doc)notFound();
 return <article className="container narrow sc-card"><h1>{doc.title}</h1><p className="muted">ASD Subacquea Sesto Continente · Versione {doc.version}</p><div style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{doc.body}</div></article>;
}
