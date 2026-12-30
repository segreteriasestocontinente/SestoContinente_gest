import {requireUser} from '@/lib/security';
import {register,fullPage} from '@/lib/admissions-server';
import {Queue} from '@/components/cda-beta/Queue';
import {Board,Setup} from '@/components/cda-beta/Board';
import '@/components/cda-beta/flow.css';
import {redirect} from 'next/navigation';
import {PageHeader,Alert,ButtonLink} from '@/components/ui/Primitives';
import {cdaClient,cdaDocumentClient,cdaPage,pageNo,UUID,ROOT,PERSONAL,record,rendererConfigured} from '@/lib/cda-beta';
import {Msg,Pager,Search,Mandates,Practices,Sessions,SessionDetail,Notices,Appeals,MemberBook} from '@/components/cda-beta/Panel';
import {DocumentVersions,ConfirmationList} from '@/components/cda-beta/Documents';
export const dynamic='force-dynamic';export const runtime='nodejs';
export default async function CdaBeta({searchParams}:{searchParams:Promise<{tab?:string;p?:string;q?:string;id?:string;msg?:string;vp?:string;versions?:string;pratica?:string;ritorno?:string}>}){
 const call=await cdaClient();let s;try{s=await call('scope')}catch{return <Alert tone="warning">Modulo CdA non disponibile. Il gestionale precedente resta operativo.</Alert>}
 if(s.board!==true)redirect('/?msg=permessi');
 const staff=s.staff===true,params=await searchParams,p=pageNo(params.p),q=typeof params.q==='string'?params.q.slice(0,100):'';
 const admin=staff&&(await (await requireUser()).supabase.rpc('is_admin')).data===true;
 const back=params.ritorno&&UUID.test(params.ritorno)?params.ritorno:undefined;
 const tabs=[...(staff?[['panoramica','Panoramica'],['ammissioni','Domande da approvare']]:[]),['sedute','Sedute e verbali'],['mandati','Mandati e cariche'],['morosita','Avvisi'],['conferme','Archivio delibere'],...(staff?[['pratiche','Adesioni da perfezionare'],['libro','Libro soci'],['ricorsi','Ricorsi']]:[])];
 const tab=tabs.some(x=>x[0]===params.tab)?params.tab!:staff?'panoramica':'sedute';
 const base=ROOT+'?tab='+tab+(back?'&ritorno='+back:'')+(q?'&q='+encodeURIComponent(q):'');
 let content;
 try{
  const board=staff&&['panoramica','ammissioni','sedute'].includes(tab)?await register():null
  if(tab==='panoramica'||tab==='ammissioni'){
   content=!board?<Alert tone="warning">Elenco non verificabile. Ricarica prima di preparare la seduta.</Alert>:tab==='panoramica'?<Board board={board}/>:<>{!board.configurato&&<Setup/>}<Queue board={board} query={q} focus={params.pratica&&UUID.test(params.pratica)?params.pratica:''}/></>
  }else if(tab==='sedute'&&staff&&typeof params.id==='string'&&UUID.test(params.id)){
   const detail=await call('seduta_dettaglio',{id:params.id}),practices=await fullPage(call,'pratiche');
   let docs=null;
   if(record(detail.seduta).stato==='conclusa'){
    try{const dc=await cdaDocumentClient(),status=await dc('status'),first=await cdaPage(dc,'versioni',1,{id:params.id}),vp=pageNo(params.versions==='1'?params.p:params.vp),data=vp===1?first:await cdaPage(dc,'versioni',vp,{id:params.id});
     docs=<DocumentVersions seduta={params.id} latest={first.items[0]??null} data={data} configured={status.renderer_configurato===true&&rendererConfigured()} base={ROOT+'?tab=sedute&id='+params.id+'&versions=1'}/>;
    }catch{docs=<Alert tone="warning">Versioni documentali non disponibili.</Alert>}
   }
   content=board?<><SessionDetail detail={detail} practices={practices} board={board}/>{docs}</>:<Alert tone="warning">Ricarica la seduta per verificare le domande.</Alert>;
  }else if(tab==='sedute'){let data;
   if(staff&&q){
    const hits=await call('coda_ammissioni',{vista:'sedute',q})
    if(!Array.isArray(hits.ids))throw Error('Ricerca sedute non disponibile')
    const ids=new Set(hits.ids),all=await fullPage(call,'sedute')
    const rows=all.items.filter(r=>ids.has(r.id))
    data={page:p,items:rows.slice((p-1)*25,p*25),more:rows.length>p*25}
   }else data=await cdaPage(call,'sedute',p)
   content=<>{staff&&<Search tab={tab} q={q}/>}<Sessions data={data} staff={staff}/><Pager data={data} base={base}/></>}
  else if(tab==='mandati'){const data=await cdaPage(call,'mandati',p),people=staff?await fullPage(call,'persone',{q}):null,roles=staff?await cdaPage(call,'cariche',p):null;content=<>{back&&<ButtonLink href={ROOT+'?tab=sedute&id='+back}>Torna alla seduta</ButtonLink>}{staff&&<Search tab={tab} q={q} back={back}/>}<Mandates back={back} data={data} people={people} roles={roles} staff={staff}/><Pager data={{...data,more:data.more||Boolean(people?.more)||Boolean(roles?.more)}} base={base}/></>}
  else if(tab==='pratiche'){const data=await cdaPage(call,'pratiche',p,{q});content=<><Search tab={tab} q={q}/><Practices data={data}/><Pager data={data} base={base}/></>}
  else if(tab==='libro'){const data=await cdaPage(call,'libro',p,{q});content=<><Search tab={tab} q={q}/><MemberBook data={data}/><Pager data={data} base={base}/></>}
  else if(tab==='morosita'){const data=await cdaPage(call,'morosita',p);content=<><Notices data={data} staff={staff}/><Pager data={data} base={base}/></>}
  else if(tab==='ricorsi'){const data=await cdaPage(call,'ricorsi_staff',p),written=await cdaPage(call,'rigetti_staff',p);content=<><Appeals data={data} written={written}/><Pager data={{...data,more:data.more||written.more}} base={base}/></>}
  else{const dc=await cdaDocumentClient(),data=await cdaPage(dc,'candidature',p);content=<><ConfirmationList data={data} personal={false}/><Pager data={data} base={base}/></>}
 }catch{content=<Alert tone="warning">Dati CdA non disponibili. Verifica i permessi o riprova.</Alert>}
 return <><PageHeader area="secretariat" icon="users" marine eyebrow="Organi sociali" title="Consiglio Direttivo" description="Sedute, deliberazioni e gestione associativa." actions={<>{admin&&<ButtonLink variant="secondary" href={ROOT+'/collaudo'}>Simula ammissioni</ButtonLink>}<ButtonLink href="/organi-sociali"  variant="secondary">Altre funzioni CdA</ButtonLink><ButtonLink href={PERSONAL} variant="secondary">Area personale</ButtonLink></>}/><Msg msg={params.msg}/><nav className="sc-operation-tabs sc-event-tabs" aria-label="Sezioni CdA">{tabs.map(([k,label])=><ButtonLink key={k} href={ROOT+'?tab='+k} variant={tab===k?'primary':'secondary'}>{label}</ButtonLink>)}</nav>{content}</>;
}
