import {register} from '@/lib/admissions-server';
import {NextStep} from '@/components/cda-beta/NextStep';
import {AssociationStatus} from '@/components/CourseEnrollmentStatus';
import {ButtonLink} from '@/components/ui/Primitives';
import CodaAdesioni from '@/components/CodaAdesioni';
import {DataTable,FilterBar,SearchBar,Pagination} from '@/components/ui/DataTable';
import {PageHeader,StatusBadge,Alert} from '@/components/ui/Primitives';
import {pageNumber,listHref,singleSearchParams} from '@/lib/module-ui';
import {tutteLePagine} from '@/lib/pagine';
import {localSearchTerms,matchesLocalSearch} from '@/lib/search-match';
import {dateFilter,uuidReference,searchTerms,requestStates,pendingRequestStates,statusTone,exactCount} from '@/lib/secretariat';
import {asRomeISO} from '@/lib/course-tools';
import {shiftDay} from '@/lib/calendar-tools';
import {isTestApplication} from '@/lib/application-config';
import Link from 'next/link';
import {SecretariatNav,PersonName} from '@/components/ui/Secretariat';
import {requireStaffForRender as requireStaff,formatDate,statoLabel,type Stato,queryMessage} from '@/lib/security';
export default async function Requests({searchParams}:{searchParams:Promise<{filtro?:string;msg?:string;q?:string;p?:string;dal?:string;al?:string;ordine?:string}>}){
 const params=singleSearchParams(await searchParams);const {msg}=params,q=(params.q??'').slice(0,80),page=pageNumber(params.p),size=30,dal=dateFilter(params.dal),al=dateFilter(params.al);
 const filtro=params.filtro==='da_gestire'||requestStates.some(s=>s===params.filtro)?params.filtro:'';
 const ordine=['recenti','meno_recenti','nome_desc'].includes(params.ordine??'')?params.ordine:'nome';
 const {supabase}=await requireStaff();
 const fields='id,nome,cognome,stato,utente_id,inviata_il,data_nascita,versione_statuto,versione_privacy';
 const reference=uuidReference(q),terms=reference?[]:localSearchTerms(searchTerms(q).join(' '));
 function base(head=false){
  let query=supabase.from('richieste').select(fields,{count:'exact',head});
  if(reference)query=query.gte('id',reference.from).lte('id',reference.to);
  if(dal)query=query.gte('inviata_il',asRomeISO(dal+'T00:00'));
  if(al)query=query.lt('inviata_il',asRomeISO(shiftDay(al,1)+'T00:00'));
  return query;
 }
 const readRequests=async()=>{
  let query=base();
  if(!terms.length){
   if(filtro==='da_gestire')query=query.in('stato',[...pendingRequestStates]);
   else if(filtro)query=query.eq('stato',filtro);
  }
  if(ordine==='recenti'||ordine==='meno_recenti')query=query.order('inviata_il',{ascending:ordine==='meno_recenti',nullsFirst:false});
  else if(ordine==='nome_desc')query=query.order('cognome',{ascending:false}).order('nome',{ascending:false});
  else query=query.order('cognome').order('nome');
  query=query.order('id');
  if(!terms.length){
   const [result,...totals]=await Promise.all([query.range((page-1)*size,page*size-1),base(true),base(true).in('stato',[...pendingRequestStates]),...requestStates.map(s=>base(true).eq('stato',s))]);
   return {...result,totals};
  }
  const archive=await tutteLePagine((da,a)=>query.range(da,a));
  const matching=(archive.data??[]).filter(row=>matchesLocalSearch([row.nome,row.cognome].filter(Boolean).join(' '),terms));
  const pending=(row:{stato:string})=>pendingRequestStates.some(s=>s===row.stato);
  const visible=matching.filter(row=>!filtro||(filtro==='da_gestire'?pending(row):row.stato===filtro));
  const count=(rows:typeof matching)=>({count:archive.error?null:rows.length,error:archive.error});
  return {data:archive.error?null:visible.slice((page-1)*size,page*size),error:archive.error,count:archive.error?null:visible.length,totals:[count(matching),count(matching.filter(pending)),...requestStates.map(s=>count(matching.filter(row=>row.stato===s)))]};
 };
 const {data,error,count,totals}=await readRequests();
 const ratifications=data?.length?await supabase.rpc('stati_ratifica_domande',{p_domande:data.map(r=>r.id)}):{data:[],error:null};
 const ratificationById=new Map<string,{stato_associativo:string;data_ratifica:string|null}>((ratifications.data??[]).map((r:{richiesta_id:string;stato_associativo:string;data_ratifica:string|null})=>[r.richiesta_id,r]));
 const board=await register(),positions=new Map(board?.posizioni.map(x=>[x.richiesta_id,x]));
 const messages:Record<string,string>={eliminato:'Domanda rimossa.',elimina_collegati:'Domanda protetta o con dati collegati.',elimina_conferma:'Conferma la rimozione.'};
 const filters=[{key:'',label:'Tutte'},{key:'da_gestire',label:'Da gestire'},...requestStates.map(s=>({key:s,label:statoLabel[s]}))];
 const href=(p:number,f=filtro)=>listHref({q,filtro:f,dal,al,ordine,p:String(p)});
 return <><PageHeader eyebrow="Segreteria" title="Domande di adesione" area="secretariat" icon="clipboard" marine description="Esamina le pratiche ricevute, le integrazioni e gli esiti." actions={process.env.CDA_V14_BETA==='1'?<ButtonLink href="/organi-sociali/cda-v14?tab=ammissioni">Prepara verbale ammissione soci {board?"("+board.posizioni.filter(x=>x.stato==="disponibile").length+")":""}</ButtonLink>:undefined}/>
 <SecretariatNav active="/gestionale/richieste"/>
 <details><summary>Gestione separata delle adesioni annuali</summary><CodaAdesioni supabase={supabase} tipo="adesioni" q={q}/></details>
 {msg&&<Alert tone={msg==='eliminato'?'success':'info'} announce>{Object.hasOwn(messages,msg)?messages[msg]:queryMessage(msg)}</Alert>}
 <nav className="sc-secretariat-tabs" aria-label="Stato della domanda">{filters.map((item,i)=><Link key={item.key} aria-current={filtro===item.key?'page':undefined} href={href(1,item.key)}>{item.label} ({exactCount(totals[i])})</Link>)}</nav>
 <FilterBar><SearchBar query={q} placeholder="Cerca nominativo o riferimento" resetHref="/gestionale/richieste">{filtro&&<input type="hidden" name="filtro" value={filtro}/>}<label>Invio dal<input type="date" name="dal" defaultValue={dal}/></label><label>Invio al<input type="date" name="al" defaultValue={al}/></label><label>Ordina per<select name="ordine" defaultValue={ordine}><option value="nome">Cognome A–Z</option><option value="nome_desc">Cognome Z–A</option><option value="recenti">Invio più recente</option><option value="meno_recenti">Invio meno recente</option></select></label></SearchBar></FilterBar>
 {error?<Alert tone="danger" announce>Impossibile leggere le domande. Riprova o contatta l’amministratore.</Alert>:<DataTable label="Domande di adesione" mobileCards><thead role="rowgroup"><tr role="row">{['Richiedente','Invio','Stato','Stato associativo','Azioni'].map(l=><th key={l} role="columnheader" scope="col">{l}</th>)}</tr></thead><tbody role="rowgroup">{data?.map(r=><tr key={r.id} role="row"><td role="cell" data-label="Richiedente"><PersonName nome={r.nome??''} cognome={r.cognome??''} href={'/gestionale/richieste/'+r.id}/><p className="tiny muted">#{r.id.slice(0,8).toUpperCase()}{isTestApplication(r)?' · COLLAUDO':''}</p></td><td role="cell" data-label="Invio"><span style={{whiteSpace:"nowrap"}}>{formatDate(r.inviata_il)}</span></td><td role="cell" data-label="Stato"><StatusBadge tone={statusTone(r.stato)}>{statoLabel[r.stato as Stato]}</StatusBadge></td><td role="cell" data-label="Stato associativo">{r.stato!=='bozza'&&<AssociationStatus status={ratificationById.get(r.id)?.stato_associativo}/>}</td><td role="cell" data-label="Azioni"><div style={{display:"flex",flexWrap:"wrap",gap:"0.5rem"}}>{positions.has(r.id)&&<NextStep compact row={positions.get(r.id)}/>} <Link className="sc-button sc-button-secondary" href={'/gestionale/richieste/'+r.id}>{r.stato==='inviata'?'Esamina domanda':r.stato==='in_verifica'?'Continua verifica':'Apri pratica'}</Link></div></td></tr>)}{!data?.length&&<tr><td colSpan={5} className="empty-cell">Nessuna domanda con questi filtri.</td></tr>}</tbody></DataTable>}
 <Pagination page={page} size={size} count={error?null:count} href={p=>href(p)} label="domande"/>
 </>;
}
