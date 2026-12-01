import {PageHeader,ButtonLink,Alert,EmptyState} from '@/components/ui/Primitives';
import {cdaClient,cdaPage,pageNo,PERSONAL} from '@/lib/cda-beta';
import {Msg,Pager,Rejects,Confirmations} from '@/components/cda-beta/Panel';
export const dynamic='force-dynamic';export const runtime='nodejs';
export default async function PersonalCda({searchParams}:{searchParams:Promise<{tab?:string;p?:string;msg?:string}>}){
 const call=await cdaClient();const params=await searchParams,p=pageNo(params.p),tab=params.tab==='rigetti'||params.tab==='conferme'?params.tab:'archivio';let content;
 try{const scope=await call('scope');if(tab==='archivio')content=<section className="sc-card"><h2>Archivio verbali</h2><Alert>{scope.associato===true?'Titolo di consultazione verificato.':'Nessun titolo di consultazione verificato.'}</Alert><EmptyState title="Nessun documento pubblicato" description="La pubblicazione delle copie consultabili deve ancora essere collegata." /></section>;else{const data=await cdaPage(call,tab,p);content=<>{tab==='rigetti'?<Rejects data={data}/>:<Confirmations data={data}/>}<Pager data={data} base={PERSONAL+'?tab='+tab}/></>}}catch{content=<Alert tone="warning">Dati CdA non disponibili.</Alert>}
 return <><PageHeader area="documents" icon="document" marine eyebrow="Area personale" title="Verbali e domande" actions={<ButtonLink href="/area-personale" variant="secondary">Torna all'area personale</ButtonLink>}/><Msg msg={params.msg}/><nav className="sc-operation-tabs sc-event-tabs" aria-label="Sezioni personali">{[['archivio','Archivio'],['rigetti','Le mie domande'],['conferme','Conferme']].map(([k,label])=><ButtonLink key={k} href={PERSONAL+'?tab='+k} variant={tab===k?'primary':'secondary'}>{label}</ButtonLink>)}</nav>{content}</>;
}
