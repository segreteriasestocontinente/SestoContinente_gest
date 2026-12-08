import AuthIdentity from '@/components/ui/AuthIdentity';
import {Icon} from '@/components/ui/Icon';
import ApplicationForm from '@/components/ApplicationForm';
import {applicationLegalConfig} from '@/lib/application-config';
import {publicStatuto} from '@/lib/statuto-public';
import {getNavigationAccess} from '@/lib/navigation-access';
import {redirect} from 'next/navigation';
import Link from 'next/link';
import {queryMessage} from '@/lib/security';
import {Alert,ButtonLink} from '@/components/ui/Primitives';
import {createClient} from '@/lib/supabase/server';

export default async function Register({searchParams}:{searchParams:Promise<{msg?:string;ok?:string}>}){
 const [{msg,ok},access]=await Promise.all([searchParams,getNavigationAccess()]);
 if(access.enabled)redirect('/smista');
 if(access.signedIn&&ok!=='verifica'){const client=await createClient();const {data:pending}=await client.rpc('registrazione_da_completare');if(pending===true)redirect('/richiesta/nuova');}
 const initial=applicationLegalConfig('00000000-0000-4000-8000-000000000001');
 const legal=process.env.SESTO_LEGAL_MANAGED==='true'&&!initial.testMode?await (await import('@/lib/legal-documents')).managedLegal(initial):initial;
 const statuto=publicStatuto();
 return <div className="sc-auth-shell sc-register-shell sc-marine-preview"><section className="sc-card sc-auth-panel"><div className="sc-auth-decoration" aria-hidden="true"/><p className="eyebrow">Registrazione e adesione</p><div className="sc-auth-title"><span className="sc-heading-icon sc-area-secretariat"><Icon name={ok==='verifica'?'mail':'users'}/></span><h1>{ok==='verifica'?'Verifica la tua email':'Registrati e presenta la domanda'}</h1></div>
 <p>Un’unica procedura: compila i dati e le dichiarazioni, verifica l’email, poi conferma l’invio alla segreteria. L’accesso ordinario si attiva soltanto dopo l’invio.</p>
 <ol className="sc-registration-steps" aria-label="Passaggi per l’adesione">{['Dati e domanda','Verifica email','Conferma invio','Verifica associativa'].map((step,i)=><li key={step} aria-current={i===(ok==='verifica'?1:0)?'step':undefined}><span>{i+1}</span>{step}</li>)}</ol>
 {msg&&queryMessage(msg)&&<Alert tone="danger" announce>{queryMessage(msg)}</Alert>}
 {ok==='verifica'?<><Alert tone="info" title="Controlla la tua email" announce>Apri il collegamento ricevuto per completare la registrazione e inviare la domanda. Puoi riprendere la procedura anche accedendo con le tue credenziali.</Alert><ButtonLink href="/accedi">Vai all’accesso</ButtonLink><p>Non è ancora arrivata? <Link href="/accedi">Richiedi una nuova email dalla pagina Accedi.</Link></p></>:<>
 {legal.testMode&&<Alert tone="warning" announce>COLLAUDO: usa soltanto dati inventati. Le dichiarazioni sono simulate.</Alert>}
 {!legal.configured&&<Alert tone="warning" announce>Registrazione non disponibile: la segreteria deve configurare lo Statuto e l’informativa privacy ufficiale.</Alert>}
 <ApplicationForm registration legalConfigured={legal.configured} testMode={legal.testMode} statutoUrl={statuto.url||legal.statutoUrl} statutoDownloadUrl={statuto.downloadUrl} privacyUrl={legal.privacyUrl} statutoVersion={legal.statutoVersion} privacyVersion={legal.privacyVersion}/></>}
 <p className="auth-bottom">Hai già un account? <Link href="/accedi">Accedi</Link></p></section><AuthIdentity/></div>;
}
