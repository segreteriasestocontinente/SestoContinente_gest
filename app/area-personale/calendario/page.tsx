import {PageHeader,Alert,StatusBadge} from '@/components/ui/Primitives';
import {requireUserForRender} from '@/lib/security';
import {personalAgenda} from '@/lib/personal-agenda';
import {romeDay,romeTime} from '@/lib/calendar-tools';
import {formatValue} from '@/lib/format';
import Link from 'next/link';
export default async function PersonalCalendar(){
 const result=await personalAgenda(await requireUserForRender());
 const items=result.items;
 const day=(i:typeof items[number])=>i.kind==='event'?i.start:romeDay(i.start);
 const days=[...new Set(items.map(day))];
 return <><PageHeader area="teaching" icon="calendar" marine eyebrow="Attività" title="Calendario personale" description="Lezioni dei corsi abilitati ed eventi con iscrizione approvata. Orari italiani." actions={!result.error&&<a className="sc-button sc-button-secondary" href="/area-personale/calendario/esporta" download="sesto-continente.ics">Esporta calendario (.ics)</a>}/>
 {result.error&&<Alert tone="warning">Alcune informazioni non sono verificabili. Esportazione sospesa.</Alert>}
 <section className="sc-card"><h2>Prossime lezioni ed eventi</h2>{!items.length&&!result.error&&<p>Nessun appuntamento in programma.</p>}{days.map(d=><div key={d}><h3>{formatValue(d)}</h3>{items.filter(i=>day(i)===d).map(i=><article key={i.kind+i.id} className="timeline-item"><strong>{i.title}</strong><p>{i.kind==='event'?formatValue(i.start)+' – '+formatValue(i.end):romeTime(i.start)+' – '+romeTime(i.end)}{i.location?' · '+i.location:''}</p>{i.cancelled?<StatusBadge tone="danger">Annullato · non partecipare</StatusBadge>:<StatusBadge tone="neutral">{i.kind==='event'?'Evento associativo':'Lezione'}</StatusBadge>}{i.enrollmentIds?.length===1&&<p><Link href={'/area-personale/corsi/'+i.enrollmentIds[0]} prefetch={false}>Apri corso</Link></p>}{i.kind==='event'&&<Link href="/area-soci">Dettaglio evento</Link>}</article>)}</div>)}</section>
 <Link href="/area-personale/corsi?tab=lezioni" prefetch={false}>Consulta la vista precedente delle lezioni</Link></>;
}
