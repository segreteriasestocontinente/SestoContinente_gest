import {register} from '@/lib/admissions-server';
import {NextStep} from '@/components/cda-beta/NextStep';
import {AssociationStatus} from '@/components/CourseEnrollmentStatus';
import {assignCourseLearner} from '@/app/istruttore/corsi/actions';
import EditForm from '@/components/EditForm';
import {PageHeader,StatusBadge,Alert,ButtonLink} from '@/components/ui/Primitives';
import {Pagination} from '@/components/ui/DataTable';
import ActionForm from '@/components/ui/ActionForm';
import {statusTone,displayName} from '@/lib/secretariat';
import {pageNumber,listHref} from '@/lib/module-ui';
import {minorAge} from '@/lib/application-input';
import {dataOra} from '@/lib/scelte';
import Dichiarazioni from '@/components/Dichiarazioni';
import {isTestApplication} from '@/lib/application-config';
import RemoveRecord from '@/components/RemoveRecord';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {requireStaff,formatDate,statoLabel,type Stato,queryMessage} from '@/lib/security';
import {takeApplicationAction} from '@/app/actions';
import ApplicationReviewForm, {type ExistingPersonMatch} from '@/components/ApplicationReviewForm';
import {declarationCheck,seasonCheck,duplicateCheck,escapeReviewPattern,type ReviewCheck} from '@/lib/application-review';
function Row({label,value}:{label:string,value:React.ReactNode}){
  return <div className="info-row"><span className="k">{label}</span><strong>{value || '—'}</strong></div>;
}
export default async function Review({params,searchParams}:{params:Promise<{id:string}>,searchParams:Promise<{msg?:string;p?:string}>}){
  const {id}=await params;
  const {msg,p}=await searchParams;const page=pageNumber(p),size=30;
  const {supabase}=await requireStaff();
  const {data:r,error:requestError}=await supabase.from('richieste').select('*,corso_edizione:corso_edizione_id(nome)').eq('id',id).maybeSingle();
  if(requestError)return <Alert tone="danger" announce>Impossibile leggere la pratica. Riprova.</Alert>;
  if(!r) notFound();
  const available=r.inviata_il&&r.stato!=='respinta';
  const [ratificationRead,courseOptions,provisional]=await Promise.all([
   available?supabase.rpc('stati_ratifica_domande',{p_domande:[r.id]}):Promise.resolve({data:null,error:null}),
   available&&!r.corso_edizione_id?supabase.from('edizioni_corsi').select('id,nome,inizio').in('stato',['programmato','attivo']).order('inizio').order('id').limit(100):Promise.resolve({data:[],error:null}),
   ['inviata','in_verifica'].includes(r.stato)?supabase.rpc('anagrafica_provvisoria_domanda',{p_domanda:r.id}):Promise.resolve({data:null,error:null}),
  ]);
  const position=r.stato==='approvata'?(await register())?.posizioni.find(x=>x.richiesta_id===r.id):undefined;
  const ratification=ratificationRead.data?.[0];
  const testMode=isTestApplication(r);
  const checks:ReviewCheck[]=[];
  let existingPerson:ExistingPersonMatch|undefined;
  if(r.stato==='in_verifica'||r.stato==='inviata'){
    const [season,cf,identity]=await Promise.all([
      supabase.from('stagioni').select('id',{count:'exact',head:true}).eq('attiva',true),
      r.codice_fiscale!=null&&!r.codice_fiscale.includes('*')?supabase.from('persone').select('id',{count:'exact',head:true}).ilike('codice_fiscale',escapeReviewPattern(r.codice_fiscale)):Promise.resolve({count:r.codice_fiscale==null?0:null,error:r.codice_fiscale!=null}),
      r.nome&&r.cognome&&r.data_nascita&&!r.nome.includes('*')&&!r.cognome.includes('*')?supabase.from('persone').select('id',{count:'exact',head:true}).ilike('nome',escapeReviewPattern(r.nome)).ilike('cognome',escapeReviewPattern(r.cognome)).eq('data_nascita',r.data_nascita):Promise.resolve({count:null,error:true}),
    ]);
    const duplicate=duplicateCheck([cf.count,identity.count],Boolean(cf.error||identity.error));
    if(!cf.error&&!identity.error&&cf.count===1&&identity.count===1&&r.codice_fiscale&&r.nome&&r.cognome&&r.data_nascita){
      const match=await supabase.from('persone').select('id,nome,cognome,data_nascita,codice_fiscale,luogo_nascita,indirizzo,civico,cap,comune,provincia_residenza,stato_residenza').ilike('codice_fiscale',escapeReviewPattern(r.codice_fiscale)).ilike('nome',escapeReviewPattern(r.nome)).ilike('cognome',escapeReviewPattern(r.cognome)).eq('data_nascita',r.data_nascita).maybeSingle();
      if(!match.error&&match.data&&provisional.data===match.data.id){duplicate.status='ok';duplicate.detail='Anagrafica già predisposta per questa domanda. Il collegamento sarà registrato con l’approvazione.';}
      else if(!match.error&&match.data){existingPerson={...match.data,residenzaDomanda:[r.indirizzo,r.civico,r.cap,r.comune,r.provincia_residenza,r.stato_residenza].filter(Boolean).join(' · ')};duplicate.status='ok';duplicate.detail=minorAge(r.data_nascita)?'Anagrafica del minore individuata. Il database richiede un tutore già collegato all’account e una relazione di tutela registrata.':'Anagrafica esistente individuata. Verifica identità e titolarità prima del collegamento esplicito.';}
    }
    if(!minorAge(r.data_nascita??'')){
      const {data:owners,error:ownersError}=await supabase.from('collegamenti_persone').select('persona_id').eq('utente_id',r.utente_id).eq('relazione','titolare');
      if(ownersError)duplicate.status='unknown',duplicate.detail='Collegamenti dell’account non verificabili. Riprova prima di approvare.';
      else if(owners?.some(owner=>owner.persona_id!==(existingPerson?.id??provisional.data))){
        duplicate.status='blocked';duplicate.detail='L’account è già intestato a un adulto diverso da quello della domanda. Verifica e correggi il collegamento oppure chiedi una domanda da un account personale distinto.';
      }
    }
    checks.push(declarationCheck(r),seasonCheck(season.count,Boolean(season.error)),duplicate);
  }
  let documentQuery=supabase.from('documenti').select('id,nome,categoria,caricato_il',{count:'exact'}).eq('utente_id',r.utente_id);
  documentQuery=r.persona_id?documentQuery.eq('persona_id',r.persona_id):documentQuery.is('persona_id',null);
  const eventQuery=supabase.from('eventi_pratica').select('id,evento,creato_il,nota_interna',{count:'exact'}).eq('richiesta_id',r.id).order('creato_il',{ascending:false}).order('id',{ascending:false}).range((page-1)*size,page*size-1);
  const documentRead=documentQuery.order('caricato_il',{ascending:false}).order('id').limit(20);
  // Only the approved detail had a new serial read; keep identical scoped queries and error semantics.
  const [approvedPosition,{data:events,error:eventError,count:eventCount},documents]=r.stato==='approvata'&&r.persona_id
    ?await Promise.all([supabase.from('adesioni').select('id,stato,stagione_id,stagioni!inner(attiva)').eq('persona_id',r.persona_id).eq('stagioni.attiva',true).limit(2),eventQuery,documentRead])
    :[null,await eventQuery,await documentRead] as const;
  const approvedAdhesion=approvedPosition&&!approvedPosition.error&&approvedPosition.data?.length===1?approvedPosition.data[0]:null;
  return <>
    <PageHeader eyebrow={'Pratica #'+r.id.slice(0,8).toUpperCase()} title={displayName(r.nome)+' '+displayName(r.cognome)} area="secretariat" icon="clipboard" marine description="Valutazione della domanda di adesione" actions={<StatusBadge tone={statusTone(r.stato)}>{statoLabel[r.stato as Stato]}</StatusBadge>}/>
    {isTestApplication(r)&&<Alert tone="warning" title="COLLAUDO">Pratica simulata, non attestazione di documenti ufficiali. {r.stato==='approvata'?'Approvazione simulata: dati registrati nel database in uso.':''}</Alert>}
    {msg && (msg!=='approvata'||r.stato==='approvata') && <p role="status" className={`notice ${['presa','approvata','integrazione','respinta'].includes(msg)?'success':'error'}`}>{msg==='approvata'&&testMode?'Domanda di collaudo approvata. Anagrafica associata nel database: si tratta di una simulazione.':queryMessage(msg)}</p>}
    <div className="sc-review-sections">
      <section className="sc-card sc-review-wide sc-review-priority"><h2>Riepilogo e gestione della pratica</h2><Row label="Data invio" value={formatDate(r.inviata_il)}/><Row label="Ultimo aggiornamento" value={dataOra(r.modificato_il)}/>
      {available&&<Row label="Stato associativo" value={<AssociationStatus status={ratification?.stato_associativo}/>}/>}
      {ratification?.data_ratifica&&<Row label="Data delibera" value={formatDate(ratification.data_ratifica)}/>}
      {available&&!r.corso_edizione_id&&(courseOptions.error?<Alert tone="warning">Corsi non verificabili.</Alert>:Boolean(courseOptions.data?.length)&&<details><summary>Assegna a un corso</summary>
       <EditForm action={assignCourseLearner} className="stack"><input type="hidden" name="richiesta_id" value={r.id}/><input type="hidden" name="origine" value="segreteria"/>
        <label>Corso<select name="edizione_id" defaultValue="" required><option value="">Seleziona</option>{courseOptions.data?.map(e=><option key={e.id} value={e.id}>{e.nome} · {formatDate(e.inizio)}</option>)}</select></label>
        <button className="button">Assegna al corso</button></EditForm></details>)}
      {r.stato==='inviata'&&<p className="muted">Esamina i dati e registra la decisione direttamente. La presa in carico viene tracciata nella stessa operazione. Se preferisci rinviare la decisione, puoi prendere in carico la pratica separatamente.</p>}
      {(r.stato==='inviata'||r.stato==='in_verifica')&&<ApplicationReviewForm key={r.id+'-'+r.modificato_il} id={r.id} expectedState={r.stato} expectedModified={r.modificato_il} testMode={testMode} checks={checks} existingPerson={existingPerson}/>}
      {r.stato==='inviata'&&<details><summary>Prendi in carico senza decidere ora</summary><ActionForm action={takeApplicationAction} className="actions"><input type="hidden" name="id" value={id}/><button type="submit" className="sc-button sc-button-secondary">Prendi in carico</button></ActionForm></details>}
      {r.stato==='approvata'&&r.persona_id&&<section aria-label="Prossimo passaggio" className="stack"><h3>Prossimo passaggio</h3>{ratification?.data_ratifica&&process.env.CDA_V14_BETA==='1'&&<ButtonLink href={'/organi-sociali/cda-v14?tab=sedute&q='+encodeURIComponent(r.cognome+' '+r.nome)}>Seduta e verbale</ButtonLink>}{process.env.CDA_V14_BETA==='1'&&!['socio_attivo','qualifica_corrente'].includes(ratification?.stato_associativo)&&<NextStep row={position}/>}{approvedPosition?.error||!approvedAdhesion?<Alert tone="warning">Posizione della stagione attiva non verificabile o non univoca. Consulta la scheda prima di procedere.</Alert>:<p>Adesione della stagione attiva: <StatusBadge tone={statusTone(approvedAdhesion.stato)}>{approvedAdhesion.stato.replaceAll('_',' ')}</StatusBadge>. Viene utilizzato il record già registrato.</p>}<div className="sc-row-actions"><ButtonLink href={'/gestionale/soci/'+r.persona_id+(approvedAdhesion?.stato==='attiva'?'':'?tab=adesioni')}>{approvedAdhesion?.stato==='attiva'?'Apri scheda socio':'Prosegui alla scheda socio · Adesioni'}</ButtonLink><ButtonLink href={'/gestionale/soci/'+r.persona_id} variant="secondary">{approvedAdhesion?.stato==='attiva'?'Apri panoramica socio':'Apri scheda socio'}</ButtonLink><ButtonLink href="/gestionale/richieste" variant="secondary">Torna alle domande</ButtonLink><ButtonLink href={`/comunicazioni/soci/${r.persona_id}`} variant="secondary">Prepara email di benvenuto</ButtonLink></div></section>}
      {r.stato==='approvata'&&<p>Verifica amministrativa completata. Tesseramento e pagamento della quota si gestiscono separatamente.</p>}
      {r.stato==='integrazione_richiesta'&&<p>In attesa delle integrazioni del richiedente.</p>}{r.stato==='bozza'&&<p>La domanda non è ancora stata inviata.</p>}
      </section>
      <section className="sc-card"><h2>Dati anagrafici</h2><Row label="Nome" value={r.nome+' '+r.cognome}/><Row label="Data di nascita" value={formatDate(r.data_nascita)}/><Row label="Comune / luogo di nascita" value={r.luogo_nascita}/><Row label="Provincia di nascita (SIGLA) e Stato" value={[r.provincia_nascita,r.stato_nascita].filter(Boolean).join(' · ')}/><Row label="Sesso per CF" value={r.sesso_cf}/><Row label="Codice fiscale" value={r.codice_fiscale??'Non acquisito'}/></section>
      <section className="sc-card"><h2>Residenza e recapiti</h2><Row label="Residenza" value={[r.indirizzo,r.civico,r.cap,r.comune,r.provincia_residenza,r.stato_residenza].filter(Boolean).join(' · ')}/><Row label="Telefono" value={r.telefono}/><Row label="Contatto di emergenza" value={[r.emergenza_nome,r.emergenza_telefono].filter(Boolean).join(' · ')||'Non acquisito'}/><Row label="Corso facoltativo" value={r.corso_edizione?.nome??'Nessun corso selezionato'}/>{r.corso_edizione_id&&<div className="stack"><p className="tiny muted">Pre-iscrizione: non modifica lo stato associativo e non abilita la frequenza. {r.stato==='approvata'?'Apri il corso per registrare esplicitamente la richiesta del corsista.':'È già visibile per l’organizzazione mentre la domanda è in istruttoria.'}</p><ButtonLink href={'/gestionale/corsi/'+r.corso_edizione_id+'?tab=allievi'} variant="secondary">Apri pre-iscrizioni del corso</ButtonLink></div>}<h3>Tutore o rappresentante</h3><Row label="Tutore" value={r.nome_tutore?r.nome_tutore+' '+r.cognome_tutore+' ('+r.parentela_tutore+')':minorAge(r.data_nascita??'')?'Non acquisito':'Non applicabile'}/></section>
      <section className="sc-card"><h2>Documenti</h2><p className="tiny muted">Documenti dell’account richiedente non collegati ad altre persone. Non sono necessariamente allegati alla singola pratica.</p>{documents.error?<Alert tone="warning">Elenco non disponibile.</Alert>:documents.data?.length?<ul>{documents.data.map(doc=><li key={doc.id}><Link prefetch={false} href={'/documenti/'+doc.id}>{doc.nome}</Link> · {doc.categoria}</li>)}</ul>:<p>Nessun documento collegato all’account.</p>}{!documents.error&&(documents.count??0)>20&&<p>Primi 20 documenti su {documents.count}. Consulta l’archivio autorizzato.</p>}<Link prefetch={false} href="/documenti">Apri archivio documenti</Link></section>
      <section className="sc-card"><h2>Dichiarazioni e consensi</h2><Row label="Presa visione" value={r.presa_visione?(testMode?'Simulata (collaudo)':'Registrata'):'Non registrata'}/><Row label="Statuto" value={r.flag_statuto?(r.versione_statuto??'Versione mancante'):'Non registrato'}/><Dichiarazioni dati={r}/></section>
      <section className="sc-card sc-review-wide"><h2>Comunicazioni</h2>{r.nota_pubblica?<p>{r.nota_pubblica}</p>:<p>Nessun messaggio al richiedente registrato nella pratica.</p>}</section>
      <section className="sc-card sc-review-wide"><h2>Cronologia</h2>{eventError?<Alert tone="danger">Impossibile leggere la cronologia.</Alert>:events?.length?<ol className="sc-timeline">{events.map(e=><li key={e.id}><strong>{testMode&&e.evento==='approvata'?'approvata (collaudo)':e.evento.replaceAll('_',' ')}</strong><time dateTime={e.creato_il}>{dataOra(e.creato_il)}</time>{e.nota_interna&&<p>Nota interna: {e.nota_interna}</p>}</li>)}</ol>:<p>Nessuna operazione registrata.</p>}<Pagination page={page} size={size} count={eventError?null:eventCount} label="eventi" href={p=>listHref({p:String(p)})}/><p className="tiny muted">Le note interne sono riservate alla segreteria.</p></section>
    </div>
    {r.stato!=='approvata'&&<section className="sc-card"><h2>Operazioni sulla pratica</h2><RemoveRecord moduleKey="richieste" id={r.id} back="richieste" label={r.nome+' '+r.cognome}/></section>}
  </>;
}
