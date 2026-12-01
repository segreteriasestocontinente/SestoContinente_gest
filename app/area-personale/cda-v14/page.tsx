import {PageHeader,ButtonLink,Alert,EmptyState} from '@/components/ui/Primitives';
import {cdaClient,cdaDocumentClient,cdaPage,pageNo,PERSONAL} from '@/lib/cda-beta';
import {Msg,Pager,Rejects} from '@/components/cda-beta/Panel';
import {ConfirmationList,PublishedArchive} from '@/components/cda-beta/Documents';
export const dynamic='force-dynamic';export const runtime='nodejs';
export default async function PersonalCda({searchParams}:{searchParams:Promise<{tab?:string;p?:string;msg?:string}>}){
 const call=await cdaClient();const params=await searchParams,p=pageNo(params.p),tab=params.tab==='rigetti'||params.tab==='conferme'?params.tab:'archivio';let content;
 try{
  if(tab==='rigetti'){const data=await cdaPage(call,'rigetti',p);content=<><Rejects data={data}/><Pager data={data} base={PERSONAL+'?tab='+tab}/></>}
  else{
   const dc=await cdaDocumentClient(),status=await dc('status');
   if(tab==='archivio'&&status.associato!==true&&status.staff!==true)content=<section className="sc-card"><Alert tone="warning">Titolo di consultazione associativa non verificato.</Alert><EmptyState title="Archivio riservato agli associati aventi diritto"/></section>;
   else{const data=await cdaPage(dc,tab==='archivio'?'archivio':'candidature',p);content=<>{tab==='archivio'?<PublishedArchive data={data}/>:<ConfirmationList data={data} personal/>}<Pager data={data} base={PERSONAL+'?tab='+tab}/></>}
  }
 }catch{content=<Alert tone="warning">Dati CdA non disponibili.</Alert>}
 return <><PageHeader area="documents" icon="document" marine eyebrow="Area personale" title="Verbali e domande" actions={<ButtonLink href="/area-personale" variant="secondary">Torna all'area personale</ButtonLink>}/><Msg msg={params.msg}/><nav className="sc-operation-tabs sc-event-tabs" aria-label="Sezioni personali">{[['archivio','Archivio'],['rigetti','Le mie domande'],['conferme','Conferme']].map(([k,label])=><ButtonLink key={k} href={PERSONAL+'?tab='+k} variant={tab===k?'primary':'secondary'}>{label}</ButtonLink>)}</nav>{content}</>;
}
