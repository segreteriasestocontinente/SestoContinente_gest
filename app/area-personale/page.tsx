import {formatDate} from '@/lib/security';
import {tesseraLabel,tesseraTone,statoTessera,oggiTessere} from '@/lib/tesseramenti-validita';
import {PageHeader,ButtonLink,StatusBadge,Alert,SectionHeader} from '@/components/ui/Primitives';
import {Icon} from '@/components/ui/Icon';
import {Pagination} from '@/components/ui/DataTable';
import {readCourseChunks} from '@/lib/course-ui';
import {tutteLePagine} from '@/lib/pagine';
import {personalTabs,selectedTab} from '@/lib/personal-ui';
import {pageNumber,singleSearchParams} from '@/lib/module-ui';
import {statusTone} from '@/lib/secretariat';
import ActionForm from '@/components/ui/ActionForm';
import {redirect} from 'next/navigation';
import {todayRome} from '@/lib/area-soci';
import {statoSingolo} from '@/lib/certificati';
import {latestMedicalDocuments} from '@/lib/medical-roster';
import {cancellationLinks} from '@/lib/course-notifications';
import {groupNotifications,personalNotificationDestination} from '@/lib/account-notifications';
import Link from 'next/link';
import {requireUserForRender as requireUser} from '@/lib/security';
import {markNotification} from './actions';
import {formatValue} from '@/lib/format';
import {personalAgenda} from '@/lib/personal-agenda';
import {personalAdhesionEntry} from '@/lib/personal-adhesion-entry';
import {adaptiveLessonFirst} from '@/lib/personal-dashboard';
export default async function PersonalArea({searchParams}:{searchParams:Promise<{tab?:string;p?:string;msg?:string;persona?:string}>}) {
 const params=singleSearchParams(await searchParams),tab=selectedTab(personalTabs,params.tab),page=pageNumber(params.p),size=20;
 const {supabase,user}=await requireUser();
 const [{data:request,error:requestError},{data:links,error:linksError}]=await Promise.all([
  supabase.from('richieste').select('id,stato').eq('utente_id',user.id).maybeSingle(),
  tutteLePagine((da,a)=>supabase.from('collegamenti_persone').select('persona_id,relazione').eq('utente_id',user.id).order('persona_id').range(da,a))
 ]);
 if(requestError||linksError)return <div className="container narrow"><h1>Area personale non disponibile</h1><p role="alert">Non è stato possibile verificare il profilo. Riprova prima di procedere.</p><Link href="/smista">Riprova</Link></div>;
 if(request?.stato!=='approvata'&&(!links||links.length===0))redirect(request?'/richiesta/stato':'/richiesta/nuova');
 const linkedIds=[...new Set(links?.map(x=>x.persona_id)??[])];
 const walletTab=['tessere','quote','brevetti'].includes(tab);
 const ids=walletTab&&params.persona?linkedIds.filter(id=>id===params.persona):linkedIds;
 const invalidWallet=walletTab&&Boolean(params.persona)&&!ids.length;
 const [{data:areaSociAccess},{data:season,error:seasonError}]=await Promise.all([supabase.rpc('area_soci_accesso'),supabase.from('stagioni').select('id,nome').eq('attiva',true).maybeSingle()]);
 const overview=tab==='panoramica';
 const agendaPromise=overview?personalAgenda({supabase,user},false):Promise.resolve(null);
 const showMemberships=overview||tab==='tessere';
 const showBalances=overview||tab==='quote';
 const needsPeople=showMemberships||showBalances||tab==='brevetti';
 const emptyPage={data:[],error:null,count:0};
 const [{data:people,error:peopleError},{data:memberships,error:membershipError},{data:certs,error:certError},{data:quotes,error:quoteError},{data:news,error:newsError,count:newsCount},{data:alerts,error:alertError,count:alertCount}]=await Promise.all([
  needsPeople&&ids.length?readCourseChunks(ids,(group,da,a)=>supabase.from('persone').select('id,nome,cognome').in('id',group).order('id').range(da,a)):Promise.resolve({data:[],error:null}),
  showMemberships&&ids.length&&season?readCourseChunks(ids,(group,da,a)=>supabase.from('adesioni').select('id,persona_id,stato').in('persona_id',group).eq('stagione_id',season.id).order('id').range(da,a)):Promise.resolve({data:[],error:null}),
  overview&&ids.length?readCourseChunks(ids,(group,da,a)=>supabase.from('stato_certificati').select('id,persona_id,scade_il,stato_certificato,documento_id,creato_il').in('persona_id',group).order('creato_il',{ascending:false}).order('id',{ascending:false}).range(da,a)):Promise.resolve({data:[],error:null}),
  showBalances&&ids.length&&season?readCourseChunks(ids,(group,da,a)=>supabase.from('saldi_quote').select('id,persona_id,stagione_id,importo_dovuto,versato,residuo').in('persona_id',group).eq('stagione_id',season.id).order('id').range(da,a)):Promise.resolve({data:[],error:null}),
  tab==='comunicazioni'?supabase.from('comunicazioni').select('id,titolo,contenuto,pubblicata_il',{count:'exact'}).eq('attiva',true).order('pubblicata_il',{ascending:false}).order('id').range((page-1)*size,page*size-1):emptyPage,
  overview||tab==='notifiche'?supabase.from('notifiche').select('id,tipo,titolo,messaggio,creata_il,riferimento',{count:'exact'}).eq('utente_id',user.id).is('letta_il',null).order('creata_il',{ascending:false}).order('id').range(overview?0:(page-1)*size,overview?2:page*size-1):emptyPage,
 ]);
 const [brevetti,[cards,courseDebts,patents],overviewCourses,upcomingEvents]=await Promise.all([
  overview?Promise.all(ids.map(async id=>{const [{data,count,error},pending]=await Promise.all([supabase.from('brevetti_allievi').select('id,persona_id,titolo,ente,ottenuto_il',{count:'exact'}).eq('persona_id',id).eq('stato_verifica','verificato').order('ottenuto_il',{ascending:false}).order('id').limit(3),supabase.from('brevetti_allievi').select('id',{count:'exact',head:true}).eq('persona_id',id).eq('stato_verifica','in_attesa')]);return {id,count:error?null:count,data:error?[]:data??[],pending:pending.error?null:pending.count};})):[],
  Promise.all([
 tab==='tessere'?readCourseChunks((memberships??[]).map(x=>x.id),(group,da,a)=>supabase.from('tesseramenti').select('id,adesione_id,ente,numero_tessera,emessa_il,scade_il,stato,numero_obbligatorio_snapshot').in('adesione_id',group).order('id').range(da,a)):{data:[],error:null},
 tab==='quote'&&season?readCourseChunks(ids,(group,da,a)=>supabase.from('saldi_corsi').select('id,persona_id,edizione_id,importo_dovuto,versato,residuo').in('persona_id',group).eq('stagione_id',season.id).order('id').range(da,a)):{data:[],error:null},
 tab==='brevetti'?readCourseChunks(ids,(group,da,a)=>supabase.from('brevetti_allievi').select('id,persona_id,titolo,ente,numero_brevetto,ottenuto_il,scade_il,origine,stato_verifica').in('persona_id',group).order('ottenuto_il',{ascending:false}).order('id').range(da,a)):{data:[],error:null}
 ]),
  overview?Promise.all(ids.map(async id=>supabase.from('iscrizioni_corsi').select('id,persona_id,edizione_id,stato').eq('persona_id',id).in('stato',['iscritto','in_attesa']).order('id',{ascending:false}).limit(3))):[],
  overview&&areaSociAccess===true?supabase.from('eventi_soci').select('id,titolo,dal,al,destinazione,stato').gte('al',todayRome()).neq('stato','annullato').order('dal').order('id').limit(3):{data:[],error:null}
 ]);
 const agenda=await agendaPromise;
 const nextLesson=agenda?.items.find(i=>i.kind==='lesson'&&!i.cancelled);
 const overviewPatents=brevetti.flatMap(b=>b.data).sort((a,b)=>(b.ottenuto_il??'').localeCompare(a.ottenuto_il??'')).slice(0,3);
 const overviewEnrollmentRows=overviewCourses.flatMap(r=>r.error?[]:r.data??[]).sort((a,b)=>Number(b.stato==='iscritto')-Number(a.stato==='iscritto'));
 const [overviewCourseNames,courseNames]=await Promise.all([
  readCourseChunks([...new Set(overviewEnrollmentRows.map(r=>r.edizione_id))],(group,da,a)=>supabase.from('edizioni_corsi').select('id,nome,inizio,fine,stato').in('id',group).order('id').range(da,a)),
  readCourseChunks([...new Set((courseDebts.data??[]).map(x=>x.edizione_id))],(group,da,a)=>supabase.from('edizioni_corsi').select('id,nome').in('id',group).order('id').range(da,a))
 ]);
 const money=(x:unknown)=>formatValue(Number(x),'importo');
 const fullName=(id:string)=>{const p=people?.find(x=>x.id===id);return p?p.nome+' '+p.cognome:'Profilo non disponibile';};
 const pageLink=(n:number)=>'?tab='+tab+'&p='+n+(walletTab&&params.persona?'&persona='+encodeURIComponent(params.persona):'');
 const own=(people??[]).filter(p=>links?.find(l=>l.persona_id===p.id)?.relazione!=='tutore'),represented=(people??[]).filter(p=>links?.find(l=>l.persona_id===p.id)?.relazione==='tutore');
 const latestCertificates=latestMedicalDocuments(certs??[]);
 const membershipKnown=!peopleError&&!membershipError&&!seasonError&&Boolean(season);
 const ownActive=membershipKnown&&own.some(p=>memberships?.some(m=>m.persona_id===p.id&&m.stato==='attiva'));
 const decision=request?.stato==='approvata'?(await supabase.rpc('stati_ratifica_domande',{p_domande:[request.id]})).data?.[0]:null;
 const titles:Record<string,string>={socio_attivo:'Ammissione deliberata dal CdA',qualifica_corrente:'Qualifica associativa attiva',in_seduta:'Domanda inserita in seduta',rinviata:'Domanda rinviata dal CdA',respinta:'Domanda respinta dal CdA',cessata:'Qualifica cessata',in_attesa_ratifica:'In attesa di approvazione CdA'};
 const adhesionEntry=personalAdhesionEntry(request?.stato,ownActive);
 if(request?.stato==='approvata'){
  adhesionEntry.title=titles[decision?.stato_associativo]??'Domanda verificata dalla segreteria'
  adhesionEntry.description=decision?.data_ratifica?'Deliberazione del '+formatDate(decision.data_ratifica)+'. Consulta il dettaglio della domanda.':'Consulta la domanda per seguire i prossimi passaggi.'
 }
 const lessonFirst=adaptiveLessonFirst(Boolean(nextLesson),request?.stato,ownActive,own.length===0&&represented.length>0);
 const severalProfiles=(people??[]).length>1;
 const personalCard=(p:NonNullable<typeof people>[number],representedPerson:boolean)=>{
  const quota=quotes?.find(q=>q.persona_id===p.id),cert=latestCertificates.get(p.id),membership=memberships?.find(a=>a.persona_id===p.id);
  const known=!seasonError&&!membershipError&&Boolean(season),quoteKnown=!seasonError&&!quoteError&&Boolean(season);
  const person=encodeURIComponent(p.id),ownHistoricalAction=!representedPerson&&own.length===1&&adhesionEntry.href==='?tab=tessere';
  return <article className="sc-adaptive-person" key={p.id} id={'sc-person-'+p.id}>
   {(severalProfiles||representedPerson)&&<h3 className="sc-adaptive-person-name">{p.nome} {p.cognome}{representedPerson&&<small>Persona rappresentata</small>}</h3>}
   <div className="sc-adaptive-status-grid">
    <div className="sc-person-status sc-adaptive-membership"><Icon name="clipboard"/><div><h3>Adesione</h3><StatusBadge tone={known&&membership?statusTone(membership.stato):'neutral'}>{seasonError||membershipError?'Non verificabile':!season?'Nessuna stagione attiva':membership?membership.stato.replaceAll('_',' '):'Non presente'}</StatusBadge>{!ownHistoricalAction&&<Link className="sc-adaptive-status-link" href={'?tab=tessere&persona='+person} prefetch={false}>Adesioni e tessere</Link>}</div></div>
    <div className="sc-person-status sc-area-certificate"><Icon name="certificate"/><div><h3>Certificato medico</h3><p>{certError?'Non verificabile':cert?formatValue(cert.scade_il)+' · '+statoSingolo(cert.stato_certificato):'Documento mancante'}</p>{!certError&&cert?.documento_id&&<Link className="sc-adaptive-status-link" href={'/area-personale/certificato/documento/'+cert.documento_id} prefetch={false}>Apri certificato</Link>}<Link className="sc-adaptive-status-link" href={'/area-personale/certificato?persona='+person} prefetch={false}>{cert?.documento_id?'Aggiorna certificato':'Carica certificato'}</Link></div></div>
    <div className="sc-person-status sc-area-finance"><Icon name="wallet"/><div><h3>Quota associativa</h3><p>{seasonError||quoteError?'Non verificabile':!season?'Nessuna stagione attiva':quota?quoteKnown&&Number(quota.residuo)===0?'Nessun residuo':money(quota.residuo)+' residui':'Non registrata'}</p><Link className="sc-adaptive-status-link" href={'?tab=quote&persona='+person} prefetch={false}>Dettaglio quote e saldi</Link></div></div>
   </div>
  </article>;
 };
 const lesson=<section className="sc-card sc-corsista-lesson"><SectionHeader title="Prossima lezione" actions={<ButtonLink href="/area-personale/calendario" variant="secondary">Calendario</ButtonLink>}/>{agenda?.error?<Alert tone="warning">Calendario non completamente verificabile.</Alert>:null}{nextLesson?<><h3>{nextLesson.title}</h3><p>{formatValue(nextLesson.start)}{nextLesson.location?' · '+nextLesson.location:''}</p>{nextLesson.enrollmentIds?.length===1&&<Link href={'/area-personale/corsi/'+nextLesson.enrollmentIds[0]} prefetch={false}>Apri corso</Link>}</>:<p>{agenda?.error?'Riprova per verificare la prossima lezione.':'Nessuna lezione abilitata in programma.'}</p>}</section>;
 return <>
 <PageHeader area="secretariat" icon="user" marine eyebrow="Area personale" title={overview?(own.length===1&&!peopleError?'Ciao, '+own[0].nome+'!':'La tua area personale'):'La tua associazione'} description={overview?'Le tue attività e la situazione associativa, in un unico posto.':'Consulta le tue attività e quelle delle persone che rappresenti.'} actions={!overview&&process.env.CDA_V14_BETA==='1'?<ButtonLink href="/area-personale/cda-v14" variant="secondary">Verbali e domande</ButtonLink>:undefined}/>
 {tab!=='panoramica'&&<details className="sc-card" open><summary>Informazioni associative e comunicazioni</summary><nav className="sc-secretariat-tabs sc-personal-tabs" aria-label="Sezioni area personale">{personalTabs.filter(([key])=>key!=='panoramica').map(([key,label])=><Link key={key} href={'?tab='+key+(walletTab&&params.persona&&['tessere','quote','brevetti'].includes(key)?'&persona='+encodeURIComponent(params.persona):'')} prefetch={false} aria-current={tab===key?'page':undefined}>{label}</Link>)}</nav></details>}

 {tab==='panoramica'&&<div className="sc-personal-dashboard sc-corsista-refinement sc-adaptive-dashboard" data-lesson-first={lessonFirst?'true':'false'}>
 {lessonFirst&&lesson}
 <section className="sc-corsista-hero" aria-labelledby="sc-adhesion-title">
  <div className="sc-corsista-hero-body"><p className="sc-corsista-kicker"><Icon name="clipboard"/> La tua adesione</p><h2 id="sc-adhesion-title">{adhesionEntry.title}</h2><p>{adhesionEntry.description}</p><p className="sc-corsista-season"><Icon name="calendar"/>{seasonError?'Stagione non verificabile':season?'Stagione '+season.nome:'Nessuna stagione attiva'}</p></div>
  <div className="sc-corsista-hero-actions"><Link href={adhesionEntry.href} prefetch={false} className="sc-corsista-primary"><Icon name={adhesionEntry.href==='/richiesta/nuova'?'plus':'clipboard'}/>{adhesionEntry.label}<Icon name="chevron-right"/></Link></div>
 </section>
 {peopleError?<Alert tone="danger">Profili non disponibili. Riprova.</Alert>:!people?.length?<Alert tone="info">Nessun profilo collegato disponibile.</Alert>:null}
 <section className="sc-adaptive-status" aria-labelledby="sc-adaptive-status-heading">
  <h2 id="sc-adaptive-status-heading">La tua situazione</h2>
  {(peopleError||certError||membershipError||quoteError||seasonError)&&<Alert tone="warning">Alcuni adempimenti non sono verificabili.</Alert>}
  {severalProfiles&&<nav aria-label="Seleziona persona" className="sc-adaptive-person-nav">{[...own,...represented].map(p=><a key={p.id} href={'#sc-person-'+p.id}>{p.nome} {p.cognome}</a>)}</nav>}
  {own.map(p=>personalCard(p,false))}
  {represented.map(p=>personalCard(p,true))}
 </section>
 {!lessonFirst&&lesson}
 <div className="sc-personal-preview sc-corsista-preview"><section className="sc-card sc-corsista-course"><h2 className="sc-adaptive-preview-title"><Link href="/area-personale/corsi" prefetch={false}>Corsi attivi e richieste<Icon name="chevron-right"/></Link></h2>{overviewCourses.some(r=>r.error)||overviewCourseNames.error?<Alert tone="warning">Iscrizioni non verificabili.</Alert>:!overviewEnrollmentRows.length?<p>Nessun corso attivo o richiesta in attesa.</p>:overviewEnrollmentRows.slice(0,3).map(r=>{const e=overviewCourseNames.data?.find(x=>x.id===r.edizione_id);return <div key={r.id} className="sc-personal-preview-row"><Icon name="course"/><div><strong><Link href={'/area-personale/corsi/'+r.id} prefetch={false}>{e?.nome??'Corso non disponibile'}</Link></strong><p>{fullName(r.persona_id)}{e?' · '+formatValue(e.inizio)+' – '+formatValue(e.fine):''}</p><StatusBadge tone={statusTone(r.stato)}>{r.stato.replaceAll('_',' ')}</StatusBadge>{e?.stato==='annullato'&&<p><StatusBadge tone="danger">Corso annullato</StatusBadge></p>}</div></div>})}</section>{areaSociAccess===true&&<section className="sc-card sc-corsista-event"><h2 className="sc-adaptive-preview-title"><Link href="/area-soci" prefetch={false}>Prossimi eventi<Icon name="chevron-right"/></Link></h2>{upcomingEvents.error?<Alert tone="warning">Eventi non disponibili.</Alert>:!upcomingEvents.data?.length?<p>Nessun evento in programma.</p>:upcomingEvents.data.map(e=><div key={e.id} className="sc-personal-preview-row"><Icon name="calendar"/><div><strong>{e.titolo}</strong><p>{formatValue(e.dal)} – {formatValue(e.al)} · {e.destinazione}</p><StatusBadge tone={e.stato==='aperto'?'success':'neutral'}>{e.stato}</StatusBadge></div></div>)}</section>}<section className="sc-card sc-corsista-patents"><h2 className="sc-adaptive-preview-title"><Link href="?tab=brevetti" prefetch={false}>I tuoi brevetti<Icon name="chevron-right"/></Link></h2>{brevetti.some(b=>b.count===null)?<Alert tone="warning">Brevetti non verificabili.</Alert>:!overviewPatents.length?<p>Nessun brevetto verificato.</p>:overviewPatents.map(b=><div key={b.id} className="sc-personal-preview-row"><Icon name="certificate"/><div><strong>{b.titolo}{b.ente?' · '+b.ente:''}</strong><p>{fullName(b.persona_id)} · {formatValue(b.ottenuto_il)}</p><StatusBadge tone="success">Verificato</StatusBadge></div></div>)}{brevetti.some(b=>b.pending===null)?<p className="muted">Brevetti in attesa non verificabili.</p>:brevetti.some(b=>(b.pending??0)>0)&&<p><Link href="?tab=brevetti">{brevetti.reduce((n,b)=>n+(b.pending??0),0)} brevetti in attesa di verifica</Link></p>}</section><section className="sc-card sc-corsista-notices"><h2 className="sc-adaptive-preview-title"><Link href="?tab=notifiche" prefetch={false}>Le tue notifiche<Icon name="chevron-right"/></Link></h2>{alertError?<Alert tone="warning">Notifiche non disponibili.</Alert>:!alerts?.length?<p>Nessuna nuova notifica.</p>:alerts.slice(0,3).map(n=><div key={n.id} className="sc-personal-preview-row"><Icon name="bell"/><div><strong>{n.titolo}</strong><p>{formatValue(n.creata_il)}</p></div></div>)}</section></div>

 <details className="sc-card"><summary>Informazioni associative e comunicazioni</summary><nav className="sc-secretariat-tabs sc-personal-tabs" aria-label="Sezioni area personale">{personalTabs.filter(([key])=>key!=='panoramica').map(([key,label])=><Link key={key} href={'?tab='+key+(walletTab&&params.persona&&['tessere','quote','brevetti'].includes(key)?'&persona='+encodeURIComponent(params.persona):'')} prefetch={false} aria-current={tab===key?'page':undefined}>{label}</Link>)}</nav></details>
 <div className="sc-adaptive-secondary">{process.env.CDA_V14_BETA==='1'?<ButtonLink href="/area-personale/cda-v14" variant="secondary">Verbali e domande</ButtonLink>:null}{request?.stato==='approvata'&&<Alert tone="info">L’approvazione della domanda non certifica il pagamento della quota o il tesseramento.</Alert>}</div>
 </div>}

 {walletTab&&params.persona&&<p><Link href={'/area-personale/profilo?persona='+encodeURIComponent(params.persona)} prefetch={false}>Torna al portafoglio</Link>{invalidWallet&&<span role="alert"> · Profilo non disponibile</span>}</p>}
 {tab==='tessere'&&<section className="sc-card"><h2>Adesioni e tesseramenti della stagione</h2>{membershipError||cards.error||seasonError?<Alert tone="warning">Dati non verificabili.</Alert>:!season?<p>Nessuna stagione attiva.</p>:people?.map(p=>{const m=memberships?.find(a=>a.persona_id===p.id);return <article className="timeline-item" key={p.id}><h3>{fullName(p.id)}</h3><p>Adesione: {m?.stato.replaceAll('_',' ')??'Non presente'}</p>{(cards.data??[]).filter(c=>c.adesione_id===m?.id).map(c=><div key={c.id}><strong>{c.ente} · {c.numero_tessera??'Numero non acquisito'}</strong><p>Scadenza {formatValue(c.scade_il)} · <StatusBadge tone={tesseraTone(statoTessera(c,oggiTessere()))}>{tesseraLabel(statoTessera(c,oggiTessere()))}</StatusBadge></p></div>)}{!(cards.data??[]).some(c=>c.adesione_id===m?.id)&&<p>Nessun tesseramento registrato.</p>}</article>;})}</section>}
 {tab==='quote'&&<section className="sc-card"><h2>Quote e saldi della stagione</h2>{seasonError||quoteError||courseDebts.error?<Alert tone="warning">Saldi non verificabili.</Alert>:!season?<p>Nessuna stagione attiva.</p>:people?.map(p=><article key={p.id} className="timeline-item"><h3>{fullName(p.id)}</h3>{(quotes??[]).filter(q=>q.persona_id===p.id).map(q=><div key={q.id}><strong>Quota associativa</strong><p>Dovuto {money(q.importo_dovuto)} · Versato {money(q.versato)} · Residuo {money(q.residuo)}</p></div>)}{(courseDebts.data??[]).filter(q=>q.persona_id===p.id).map(q=><div key={q.id}><strong>{courseNames.data?.find(e=>e.id===q.edizione_id)?.nome??'Quota corso'}</strong><p>Dovuto {money(q.importo_dovuto)} · Versato {money(q.versato)} · Residuo {money(q.residuo)}</p></div>)}{!(quotes??[]).some(q=>q.persona_id===p.id)&&!(courseDebts.data??[]).some(q=>q.persona_id===p.id)&&<p>Nessuna quota registrata.</p>}</article>)}</section>}
 {tab==='brevetti'&&<section className="sc-card"><h2>Brevetti</h2><ButtonLink href={'/area-personale/profilo'+(params.persona?'?persona='+encodeURIComponent(params.persona):'')} variant="secondary">Aggiungi o modifica brevetti esterni</ButtonLink>{patents.error?<Alert tone="warning">Brevetti non disponibili.</Alert>:!patents.data?.length?<p>Nessun brevetto registrato.</p>:patents.data.slice((page-1)*size,page*size).map(b=><article className="timeline-item" key={b.id}><h3>{b.titolo}</h3><p>{fullName(b.persona_id)} · {b.ente??'Ente non indicato'} · {b.origine==='esterno'?'Esterno':'Interno o storico'}</p><StatusBadge tone={b.stato_verifica==='verificato'?'success':b.stato_verifica==='respinto'?'danger':'warning'}>{b.stato_verifica.replaceAll('_',' ')}</StatusBadge><p>Numero {b.numero_brevetto??'Non acquisito'} · Rilasciato {formatValue(b.ottenuto_il)} · Scadenza {formatValue(b.scade_il)}</p></article>)}<Pagination page={page} size={size} count={patents.error?null:patents.data?.length??0} href={pageLink} label="brevetti"/></section>}
 {tab==='notifiche'&&<section className="sc-card sc-notification-list" id="notifiche"><h2>Notifiche da leggere</h2><p><Link href="/notifiche" prefetch={false}>Storico e preferenze notifiche</Link></p>{params.msg==='letta'&&<Alert tone="success">Notifica segnata come letta.</Alert>}{params.msg==='notifica_errore'&&<Alert tone="warning">Impossibile aggiornare la notifica.</Alert>}{alertError?<Alert tone="warning">Notifiche non disponibili.</Alert>:alerts?.length?groupNotifications(alerts).map(g=><section key={g.topic} aria-label={g.topic}><h3>{g.topic}</h3>{g.items.map(n=><article className="timeline-item" key={n.id}><strong>{n.titolo}</strong><p className="sc-prewrap">{n.messaggio}</p>{personalNotificationDestination(n.tipo)&&!cancellationLinks(n,[],true).length&&<p><Link href={personalNotificationDestination(n.tipo)!.href} prefetch={false}>{personalNotificationDestination(n.tipo)!.label}</Link></p>}{cancellationLinks(n,[],true).map(l=><p key={l.href}><Link href={l.href}>{l.label}</Link></p>)}<p className="tiny muted">{formatValue(n.creata_il)}</p><ActionForm action={markNotification}><input type="hidden" name="id" value={n.id}/><button className="button ghost">Segna come letta</button></ActionForm></article>)}</section>):<p>Nessuna nuova notifica.</p>}<Pagination page={page} size={size} count={alertError?null:alertCount} href={pageLink} label="notifiche"/><p className="tiny muted">Segnare una notifica come letta non risolve l’eventuale scadenza.</p></section>}
 {tab==='comunicazioni'&&<section className="sc-card"><h2>Comunicazioni</h2>{newsError?<Alert tone="warning">Comunicazioni non disponibili.</Alert>:news?.length?news.map(n=><article className="timeline-item" key={n.id}><h3>{n.titolo}</h3><p className="sc-prewrap">{n.contenuto}</p><small>{formatValue(n.pubblicata_il)}</small></article>):<p>Nessuna comunicazione recente.</p>}<Pagination page={page} size={size} count={newsError?null:newsCount} href={pageLink} label="comunicazioni"/></section>}
 </>;
}
