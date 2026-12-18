import AuthIdentity from '@/components/ui/AuthIdentity';
import {PageHeader} from '@/components/ui/Primitives';
import {applicationLegalConfig,isTestApplication} from '@/lib/application-config';
import {publicStatuto} from '@/lib/statuto-public';
import {versioneImmagini} from '@/lib/scelte';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import ApplicationForm from '@/components/ApplicationForm';
import { queryMessage, requireRegistrationUser } from '@/lib/security';
import {formatValue} from '@/lib/format';
export default async function NewRequest({searchParams}:{searchParams:Promise<{msg?:string}>}) {
  const { msg } = await searchParams;
  const {supabase,user,pending} = await requireRegistrationUser();
  if (!user.email_confirmed_at) return <div className="container narrow"><h1>Verifica prima la tua email</h1><p>Per presentare la richiesta devi confermare l'indirizzo utilizzato nella registrazione.</p><Link href="/accedi">Torna all'accesso</Link></div>;
  const {data:request,error:requestError} = await supabase.from('richieste').select('*').eq('utente_id',user.id).maybeSingle();
  if(requestError)return <div className="container narrow"><h1>Domanda non disponibile</h1><p>Impossibile leggere la pratica. Riprova o contatta la segreteria.</p></div>;
  if (request && !['bozza','integrazione_richiesta'].includes(request.stato)) redirect('/richiesta/stato');
  const {data:courseData,error:courseError}=await supabase.rpc('corsi_per_domanda');
  if(courseError)return <div className="container narrow"><h1>Catalogo corsi non disponibile</h1><p>Impossibile verificare le edizioni selezionabili. Riprova prima di salvare la domanda.</p></div>;
  const courses=(courseData??[]).map((c:{edizione_id:string;nome:string;inizio:string;fine:string;aperto:boolean})=>({id:c.edizione_id,label:`${c.nome} · ${formatValue(c.inizio)} – ${formatValue(c.fine)}${c.aperto?'':' · scelta già salvata, edizione non più aperta'}`}));
  const enteResult=request?.ente_appartenenza_id?await supabase.from('enti_appartenenza').select('id,nome,comune').eq('id',request.ente_appartenenza_id).maybeSingle():{data:null,error:null};
  if(enteResult.error)return <div className="container narrow"><h1>Ente non disponibile</h1><p>Impossibile leggere l’ente collegato alla domanda. Riprova.</p></div>;
  const initialLegal=applicationLegalConfig(user.id);
  const legal=process.env.SESTO_LEGAL_MANAGED==='true'&&!initialLegal.testMode?await (await import('@/lib/legal-documents')).managedLegal(initialLegal):initialLegal;
  const {data:scelta,error:sceltaError}=await supabase.from('scelte_iscrizione').select('id,scelta,versione').eq('utente_id',user.id).eq('tipo','immagini').order('id',{ascending:false}).limit(1).maybeSingle();
  if(sceltaError)return <div className="container narrow"><h1>Scelte non disponibili</h1><p>Non è possibile leggere le dichiarazioni già registrate. Riprova prima di modificare la domanda.</p><Link href="/richiesta/stato">Torna alla domanda</Link></div>;
  if(request&&(request.versione_statuto||request.versione_privacy)&&isTestApplication(request)!==legal.testMode)return <div className="container narrow"><h1>Modalità della pratica non disponibile</h1><p>Non è possibile convertire una pratica reale in collaudo o viceversa. Contatta la segreteria.</p><Link href="/richiesta/stato">Torna alla pratica</Link></div>;
  return <div className="sc-marine-applicant-shell sc-marine-preview"><div className="container narrow sc-applicant-page"><div className="sc-marine-applicant-art" aria-hidden="true"/><PageHeader area="secretariat" icon="clipboard" marine eyebrow="Adesione all'associazione" title={request?.stato==='integrazione_richiesta'?'Completa la tua domanda':'Compila la domanda'} description="Compila i dati richiesti. La domanda sarà esaminata dalla segreteria."/>
    <ol className="sc-registration-steps" aria-label="Passaggi per l’adesione">{['Creazione account','Verifica email','Domanda di adesione','Verifica associativa'].map((step,i)=><li key={step} aria-current={i===2?'step':undefined}><span>{i+1}</span>{step}</li>)}</ol>
    
    {request?.stato==='integrazione_richiesta' && <div className="notice"><strong>Informazioni richieste dalla segreteria:</strong> {request.nota_pubblica}</div>}
    {msg && <div className="notice error" role="alert">{queryMessage(msg)}</div>}
    <ApplicationForm saved={request?{...request,flag_statuto:request.versione_statuto===legal.statutoVersion&&request.flag_statuto,flag_privacy:request.versione_privacy===legal.privacyVersion&&request.flag_privacy}:pending&&user.user_metadata?.registrazione_domanda?{...user.user_metadata.registrazione_domanda,flag_statuto:user.user_metadata.registrazione_domanda.versione_statuto===legal.statutoVersion,flag_privacy:user.user_metadata.registrazione_domanda.versione_privacy===legal.privacyVersion}:null} initialEnte={enteResult.data} courses={courses} sceltaRegistrata={scelta?.versione===(legal.testMode?'TEST-COLLAUDO-1':versioneImmagini)?scelta.scelta:pending?user.user_metadata?.immagini==='si'?true:user.user_metadata?.immagini==='no'?false:null:null} sceltaAttesa={scelta?String(scelta.id):null} legalConfigured={legal.configured} testMode={legal.testMode} statutoUrl={legal.statutoUrl} statutoDownloadUrl={publicStatuto().downloadUrl} privacyUrl={legal.privacyUrl} statutoVersion={legal.statutoVersion} privacyVersion={legal.privacyVersion} registrationPending={pending} />
  </div><AuthIdentity/></div>;
}
