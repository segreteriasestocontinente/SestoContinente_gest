import {requireAdmin} from '@/lib/security';
import {readPrivacy,privacyVersions,privacyHref} from '@/lib/legal-documents';
import {applicationLegalConfig} from '@/lib/application-config';
import {PageHeader,Alert} from '@/components/ui/Primitives';
import EditForm from '@/components/EditForm';
import {publishAction} from './actions';
import Link from 'next/link';
export const dynamic='force-dynamic';
export default async function Page({searchParams}:{searchParams:Promise<{msg?:string}>}){
 await requireAdmin();
 const {msg}=await searchParams,cfg=applicationLegalConfig('');
 const current=await readPrivacy().catch(()=>null),versions=await privacyVersions().catch(()=>null);
 return <><PageHeader area="system" icon="settings" title="Statuto e privacy" description="Gestisci il testo dell’informativa, le versioni pubblicate e i documenti associativi."/>
 {msg==='pubblicata'&&<Alert tone="success">Nuova versione pubblicata.</Alert>}
 <section className="sc-card"><h2>Statuto associativo</h2>{cfg.statutoUrl?<a href={cfg.statutoUrl} target="_blank" rel="noopener noreferrer">Apri Statuto · {cfg.statutoVersion}</a>:<Alert tone="warning">Statuto non configurato.</Alert>}<p>Lo Statuto ufficiale resta distinto dall’informativa. Le modifiche richiedono il documento associativo approvato.</p></section>
 {!current||!versions?<Alert tone="danger">Archivio informativa non disponibile. Le modifiche sono bloccate.</Alert>:<><section className="sc-card"><h2>Informativa corrente</h2><p>Versione {current.version} · <Link href={privacyHref(current.version)} target="_blank">Anteprima pubblica</Link></p>
 <EditForm key={current.version} action={publishAction} className="stack" successHref="/gestionale/amministrazione-dati/statuto-privacy?msg=pubblicata"><input type="hidden" name="versione_attesa" value={current.version}/><label>Titolo<input name="titolo" required maxLength={160} defaultValue={current.title}/></label><label>Testo dell’informativa<textarea name="testo" rows={24} required minLength={200} maxLength={40000} defaultValue={current.body}/></label><p>La pubblicazione crea una nuova versione. Le dichiarazioni già registrate mantengono il riferimento alla versione accettata. Non inserire dati personali di singoli soci, credenziali o informazioni riservate: il testo sarà pubblico.</p><label className="check-label"><input type="checkbox" name="conferma" required/> Confermo che il testo è stato approvato dal titolare del trattamento.</label><button className="button">Pubblica nuova versione</button></EditForm></section><section className="sc-card"><h2>Versioni pubblicate</h2>{versions.map(v=><p key={v}><Link href={privacyHref(v)} target="_blank">{v}</Link>{v===current.version?' · Corrente':''}</p>)}</section></>}</>;
}
