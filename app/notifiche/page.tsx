import {PageHeader,Alert} from '@/components/ui/Primitives';
import {Pagination} from '@/components/ui/DataTable';
import {pageNumber} from '@/lib/module-ui';
import ActionForm from '@/components/ui/ActionForm';
import Link from 'next/link';
import {formatDate,readRolesForRender,requireUserForRender as requireUser} from '@/lib/security';
import {markAccountNotification,saveNotificationPreference} from './actions';
import {cancellationLinks} from '@/lib/course-notifications';
import {groupNotifications,personalNotificationDestination} from '@/lib/account-notifications';

export default async function AccountNotifications({searchParams}:{searchParams:Promise<{p?:string;msg?:string;stato?:string}>}){
 const {supabase,user}=await requireUser();
 const {p,msg,stato}=await searchParams;
 const page=pageNumber(p),size=30,read=stato==='lette';
 const query=supabase.from('notifiche').select('id,tipo,titolo,messaggio,creata_il,riferimento,letta_il',{count:'exact'}).eq('utente_id',user.id);
 const [{data,error,count},roleResult]=await Promise.all([(read?query.not('letta_il','is',null):query.is('letta_il',null)).order('creata_il',{ascending:false}).order('id').range((page-1)*size,page*size-1),readRolesForRender(supabase,user.id)]);
 const roles=roleResult.error?[]:(roleResult.data??[]).map(r=>r.ruolo);
 const personal=roles.some(r=>r==='socio'||r==='tutore');
 return <div className="container narrow">
 <PageHeader area="calendar" icon="bell" marine eyebrow="Account" title="Le mie notifiche" description="Consulta le comunicazioni destinate al tuo account."/>
 {msg==='letta'&&<Alert tone="success" announce>Notifica segnata come letta.</Alert>}
 {msg==='errore'&&<Alert tone="warning" announce>Impossibile aggiornare la notifica.</Alert>}
 {msg==='preferenze'&&<Alert tone="success" announce>Preferenze salvate.</Alert>}
 {msg==='preferenze_errore'&&<Alert tone="warning" announce>Preferenze non salvate. Riprova.</Alert>}
 <nav aria-label="Stato notifiche" className="buttons"><Link className="button ghost" prefetch={false} aria-current={!read?'page':undefined} href="/notifiche">Da leggere</Link><Link className="button ghost" prefetch={false} aria-current={read?'page':undefined} href="/notifiche?stato=lette">Già lette</Link></nav>
 <section className="sc-card sc-notification-list"><h2>{read?'Notifiche già lette':'Notifiche da leggere'}</h2>
 {error?<Alert tone="warning">Notifiche non disponibili. Riprova.</Alert>:data?.length?groupNotifications(data).map(g=><section key={g.topic} aria-label={g.topic}><h3>{g.topic}</h3>{g.items.map(n=>{const links=cancellationLinks(n,roles);const dest=personal&&!links.length?personalNotificationDestination(n.tipo):null;return <article className="timeline-item" key={n.id}><strong>{n.titolo}</strong><p className="sc-prewrap">{n.messaggio}</p>{dest&&<p><Link href={dest.href} prefetch={false}>{dest.label}</Link></p>}{n.tipo==='sollecito_certificato'&&!dest&&<p><a href="/area-personale/certificato">Carica il certificato medico richiesto</a></p>}{links.map(l=><p key={l.href}><Link href={l.href} prefetch={false}>{l.label}</Link></p>)}<p className="tiny muted">{formatDate(n.creata_il)}{read&&n.letta_il?' · Letta: '+formatDate(n.letta_il):''}</p>{!read&&<ActionForm action={markAccountNotification}><input type="hidden" name="id" value={n.id}/><button type="submit" className="button ghost">Segna come letta</button></ActionForm>}</article>;})}</section>):<p>{read?'Nessuna notifica già letta.':'Nessuna nuova notifica.'}</p>}
 <Pagination page={page} size={size} count={error?null:count} href={p=>'/notifiche?'+(read?'stato=lette&':'')+'p='+p} label="notifiche"/>
 <p className="tiny muted">Segnare una notifica come letta non risolve l’eventuale scadenza.</p>
 </section>
 <section className="sc-card"><h2>Preferenze notifiche</h2><p>Le comunicazioni interne rimangono disponibili. I promemoria automatici via email, se attivati dall'associazione, non contengono dettagli personali o sanitari. Le email di sicurezza dell'account e le comunicazioni dirette non cambiano.</p><ActionForm action={saveNotificationPreference}><label><input type="checkbox" name="automatiche" value="si" defaultChecked={user.user_metadata?.sc_auto_email!==false}/> Ricevi promemoria automatici via email</label><button type="submit" className="button">Salva preferenze</button></ActionForm></section>
 </div>;
}
