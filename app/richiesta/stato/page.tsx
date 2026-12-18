import {AssociationStatus} from '@/components/CourseEnrollmentStatus';
import AuthIdentity from '@/components/ui/AuthIdentity';
import {PageHeader} from '@/components/ui/Primitives';
import {Alert,StatusBadge,ButtonLink} from '@/components/ui/Primitives';
import Dichiarazioni from '@/components/Dichiarazioni';
import {isTestApplication} from '@/lib/application-config';
import Link from 'next/link';
import { requireUser, formatDate, statoLabel, type Stato, queryMessage } from '@/lib/security';
export default async function RequestStatus({searchParams}:{searchParams:Promise<{msg?:string}>}) {
  const {msg}=await searchParams;
  const {supabase,user}=await requireUser();
  const {data:r,error}=await supabase.from('richieste').select('*,ente_appartenenza:ente_appartenenza_id(nome,comune),corso_edizione:corso_edizione_id(nome)').eq('utente_id',user.id).maybeSingle();
  if (error) return <div className="container narrow"><h1>Impossibile leggere la richiesta</h1><p>Riprova o contatta la segreteria.</p></div>;
  if (!r) return <div className="container narrow"><p className="eyebrow">Area richiedente</p><h1>Nessuna domanda presentata</h1><p>Puoi compilare la domanda o salvare una bozza.</p><Link className="button" href="/richiesta/nuova">Compila domanda</Link></div>;
  const ratification=r.stato==='bozza'?null:(await supabase.rpc('stati_ratifica_domande',{p_domande:[r.id]})).data?.[0];
  return <div className="sc-marine-applicant-shell sc-marine-preview"><div className="container narrow sc-applicant-page"><div className="sc-marine-applicant-art" aria-hidden="true"/><PageHeader area="secretariat" icon="clipboard" marine eyebrow="Area richiedente" title={r.stato==='inviata'?'Domanda inviata':'La tua domanda'} description={r.stato==='inviata'?'La tua richiesta è stata ricevuta ed è in attesa di verifica da parte dell’associazione.':'Qui trovi lo stato della tua richiesta di adesione.'}/>
    <ol className="sc-registration-steps" aria-label="Passaggi per l’adesione">{['Creazione account','Verifica email','Domanda di adesione','Verifica associativa'].map((step,i)=><li key={step} aria-current={i===(r.stato==='bozza'||r.stato==='integrazione_richiesta'?2:3)?'step':undefined}><span>{i+1}</span>{step}</li>)}</ol>
    {isTestApplication(r)&&<div className="notice warning">COLLAUDO — domanda simulata, non valida come adesione reale.</div>}
    {msg && <Alert tone={(msg==='inviata'&&r.inviata_il)||(msg==='salvata'&&r.stato==='bozza')?'success':'info'} announce>{msg==='inviata'&&!r.inviata_il?'Invio non confermato. Controlla lo stato della domanda.':msg==='salvata'&&r.stato!=='bozza'?'Consulta lo stato attuale della domanda.':queryMessage(msg)}</Alert>}
    {['inviata','in_verifica'].includes(r.stato)&&<Alert tone="info" title="La tua domanda è in revisione">La segreteria dell’associazione sta verificando i dati che hai inserito. Ti aggiorneremo al termine della verifica.</Alert>}
    <div className="panel status-panel"><div className="detail-top"><div><div className="muted tiny">Riferimento domanda</div><h2>{r.nome} {r.cognome}</h2><p className="tiny muted">#{r.id.slice(0,8).toUpperCase()}</p></div><StatusBadge tone={r.stato==='approvata'?'success':r.stato==='respinta'?'danger':r.stato==='integrazione_richiesta'?'warning':'info'}>{statoLabel[r.stato as Stato]}</StatusBadge></div>
      <div className="detail-grid">{r.stato!=='bozza'&&<div><span className="k">Stato associativo</span><AssociationStatus status={ratification?.stato_associativo}/>{ratification?.data_ratifica&&<p>Delibera del {formatDate(ratification.data_ratifica)}</p>}</div>}<div><span className="k">Richiedente</span><strong>{r.nome} {r.cognome}</strong></div><div><span className="k">Data invio</span><strong>{formatDate(r.inviata_il)}</strong></div><div><span className="k">Ultimo aggiornamento</span><strong>{formatDate(r.modificato_il)}</strong></div><div><span className="k">Email account</span><strong>{user.email}</strong></div><div><span className="k">Ente di appartenenza</span><strong>{r.ente_appartenenza?[r.ente_appartenenza.nome,r.ente_appartenenza.comune].filter(Boolean).join(' · '):'Nessun ente selezionato'}</strong></div><div><span className="k">Corso facoltativo</span><strong>{r.corso_edizione?.nome??'Nessun corso selezionato'}</strong>{r.corso_edizione&&<p className="tiny muted">Pre-iscrizione collegata alla domanda. Non equivale a iscrizione confermata o abilitazione alla partecipazione.</p>}</div></div>
      <ol className="sc-status-steps" aria-label="Avanzamento della domanda">{['Compilazione','Ricezione','Verifica','Esito'].map((step,i)=>{const current=r.stato==='bozza'?0:r.stato==='inviata'?1:['in_verifica','integrazione_richiesta'].includes(r.stato)?2:3;return <li key={step} aria-current={i===current?'step':undefined} className={i<current?'is-complete':''}><span>{i+1}</span>{step}</li>;})}</ol><Dichiarazioni dati={r}/>
      {r.nota_pubblica && <Alert tone={r.stato==='integrazione_richiesta'?'warning':'info'} title={r.stato==='integrazione_richiesta'?'Informazioni richieste dalla segreteria':'Messaggio della segreteria'}>{r.nota_pubblica}</Alert>}
      {r.stato==='bozza' && <div className="actions"><Link className="button" href="/richiesta/nuova">Continua compilazione</Link></div>}
      {r.stato==='integrazione_richiesta' && <div className="actions"><Link className="button" href="/richiesta/nuova">Completa le integrazioni richieste</Link></div>}
      {r.stato==='approvata' && <div className="actions"><Link className="button" href="/area-personale">Vai alla tua area personale</Link></div>}
      {['inviata','in_verifica'].includes(r.stato) && <p className="muted">La segreteria sta gestendo la tua pratica. Non sono richieste altre azioni al momento.</p>}{r.stato==='respinta'&&<p>Consulta il messaggio della segreteria. Per chiarimenti contattala direttamente.</p>}
    </div><p className="muted tiny">L'approvazione non conferma l'avvenuto pagamento della quota o il tesseramento.</p>
  </div><AuthIdentity/></div>;
}
