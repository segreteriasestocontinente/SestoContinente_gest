import {notFound} from 'next/navigation';
import Link from 'next/link';
import {requireUserForRender} from '@/lib/security';
import {readCourseChunks} from '@/lib/course-ui';
import {reservationState,reservationBlockAction} from '@/lib/course-reservation-ui';
import {PageHeader,Alert,StatusBadge} from '@/components/ui/Primitives';
import {formatValue} from '@/lib/format';
import {tutteLePagine} from '@/lib/pagine';
export default async function CourseDetail({params}:{params:Promise<{id:string}>}){
 const {id}=await params;if(!/^[a-f0-9-]{36}$/i.test(id))notFound();
 const {supabase,user}=await requireUserForRender();
 const links=await tutteLePagine((a,b)=>supabase.from('collegamenti_persone').select('persona_id').eq('utente_id',user.id).order('persona_id').range(a,b));
 if(links.error)return <Alert tone="warning">Profilo non verificabile.</Alert>;
 const ids=(links.data??[]).map(x=>x.persona_id);if(!ids.length)notFound();
 const {data:enrollment,error}=await supabase.from('iscrizioni_corsi').select('id,persona_id,edizione_id,stato,riserva_autorizzata_il').eq('id',id).maybeSingle();
 if(error||!enrollment||!ids.includes(enrollment.persona_id))notFound();
 const e=enrollment,readDidactic=['iscritto','concluso'].includes(e.stato);
 const [edition,person,eligibility,lessons,files,presences]=await Promise.all([
 supabase.from('edizioni_corsi').select('id,nome,inizio,fine,stato,direttore_id').eq('id',e.edizione_id).maybeSingle(),
 supabase.from('persone').select('nome,cognome').eq('id',e.persona_id).maybeSingle(),
 e.stato==='iscritto'||e.riserva_autorizzata_il?supabase.from('gest_idoneita_riserva').select('esito').eq('id',e.id).maybeSingle():Promise.resolve({data:null,error:null}),
 readCourseChunks(readDidactic?[e.edizione_id]:[],(g,a,b)=>supabase.from('lezioni').select('id,titolo,inizio,fine,annullata_il').in('edizione_id',g).order('inizio').order('id').range(a,b)),
 readCourseChunks(readDidactic?[e.edizione_id]:[],(g,a,b)=>supabase.from('gest_elenco_documenti').select('id,nome').in('edizione_id',g).eq('ambito','didattica').eq('visibilita','soci').order('id').range(a,b)),
 readCourseChunks([e.persona_id],(g,a,b)=>supabase.from('presenze').select('id,lezione_id,presente,registrata_il').in('persona_id',g).order('id').range(a,b))
 ]);
 const course=edition.data,reserve=reservationState(eligibility.data?.esito);
 const instructor=readDidactic&&course?.direttore_id?await supabase.from('persone').select('nome,cognome').eq('id',course.direttore_id).maybeSingle():null;
 const held=(lessons.data??[]).filter(l=>!l.annullata_il&&Date.parse(l.fine)<Date.now()),records=presences.data??[];
 const present=held.filter(l=>records.some(p=>p.lezione_id===l.id&&p.presente===true)).length;
 const confirmed=e.stato==='iscritto'&&reserve.state==='idonea'&&!eligibility.error&&Boolean(course&&['programmato','attivo'].includes(course.stato));
 return <><Link href="/area-personale/corsi" prefetch={false}>Torna ai corsi</Link><PageHeader area="teaching" icon="course" marine eyebrow="Il mio corso" title={course?.nome??'Corso non disponibile'} description={person.data?[person.data.nome,person.data.cognome].join(' '):'Profilo non disponibile'}/>
 <section className="sc-card"><h2>Iscrizione</h2><p>{course?formatValue(course.inizio)+' – '+formatValue(course.fine):'Date non verificabili'}</p><StatusBadge tone={confirmed?'success':'warning'}>{course?.stato==='annullato'?'Corso annullato':e.stato==='in_attesa'?'In attesa di approvazione':e.stato==='iscritto'||e.riserva_autorizzata_il?reserve.label:e.stato.replaceAll('_',' ')}</StatusBadge>
 {e.stato==='iscritto'&&!confirmed&&<Alert tone="warning">Frequenza non confermata: verifica con la segreteria.</Alert>}
 {reserve.blockDetails.map((r,j)=>{const a=reservationBlockAction(r.code,e.persona_id);return <p key={j}>{r.label} · {a.href?<Link href={a.href}>{a.label}</Link>:a.label}</p>;})}
 {readDidactic&&<p>Istruttore responsabile: {instructor?.data?[instructor.data.nome,instructor.data.cognome].join(' '):'Contatta la segreteria'}</p>}</section>
 {readDidactic&&<><section className="sc-card"><h2>Lezioni e presenze</h2>{lessons.error||presences.error?<Alert tone="warning">Avanzamento non verificabile.</Alert>:<><p><strong>{present} / {held.length}</strong> lezioni svolte con presenza registrata.</p><p className="tiny muted">Il dato non certifica l’idoneità didattica o il brevetto.</p></>}
 {(lessons.data??[]).map(l=>{const p=records.find(r=>r.lezione_id===l.id);return <article key={l.id} className="timeline-item"><strong>{l.titolo}</strong><p>{formatValue(l.inizio)} – {formatValue(l.fine)}</p>{l.annullata_il?<StatusBadge tone="danger">Annullata</StatusBadge>:p?<StatusBadge tone={p.presente===true?'success':p.presente===false?'warning':'neutral'}>{p.presente===true?'Presente':p.presente===false?'Assente':'Non registrata'}</StatusBadge>:<p className="muted">Presenza non registrata</p>}</article>;})}
 <Link href="/area-personale/corsi?tab=presenze" prefetch={false}>Tutto lo storico delle presenze</Link></section>
 <section className="sc-card"><h2>Materiali didattici</h2>{files.error?<Alert tone="warning">Materiali non disponibili.</Alert>:!files.data?.length?<p>Nessun materiale pubblicato.</p>:files.data.map(f=><p key={f.id}><Link href={'/documenti/'+f.id} prefetch={false}>{f.nome}</Link></p>)}</section></>}
 {!readDidactic&&<section className="sc-card"><h2>Storico</h2><Link href="/area-personale/corsi?tab=presenze" prefetch={false}>Consulta le presenze già registrate</Link></section>}</>;
}
