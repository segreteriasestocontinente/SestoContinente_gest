import CourseLegacyAnchor from '@/components/CourseLegacyAnchor';
import {PageHeader,ButtonLink,StatusBadge,Alert,MetricCard,QuickActionLink} from '@/components/ui/Primitives';
import {DataTable,Pagination} from '@/components/ui/DataTable';
import SearchableSelect from '@/components/ui/SearchableSelect';
import CourseStudentPicker from '@/components/CourseStudentPicker';
import CourseLessonFields from '@/components/CourseLessonFields';
import {courseTab,courseTabs,courseViewHref,readCourseChunks,courseDisciplineIcon} from '@/lib/course-ui';
import {statusTone} from '@/lib/secretariat';
import {romeDay,shiftDay} from '@/lib/calendar-tools';
import {pageNumber,singleSearchParams} from '@/lib/module-ui';
import {Drawer,ConfirmDialog} from '@/components/ui/Drawer';
import ActionForm from '@/components/ui/ActionForm';
import {statoSingolo} from '@/lib/certificati';
import CancelEditButton from '@/components/CancelEditButton';
import EditForm from '@/components/EditForm';
import Cronologia from '@/components/Cronologia';
import {tutteLePagine} from '@/lib/pagine';
import Link from '@/components/ui/PrivateLink';
import {notFound} from 'next/navigation';
import {requireStaffForRender as requireStaff} from '@/lib/security';
import {UUID_RE,courseName,formatRome,ENROLLMENT_STATES,COURSE_STATES} from '@/lib/course-tools';
import {formatValue} from '@/lib/format';
import LessonComposer from '@/components/LessonComposer';
import {addEnrollment,authorizeInstructorEnrollment,addInstructor,createLesson,deleteEdition,recordClassAttendance,removeInstructor,setCourseProgram,updateEdition,updateEnrollment} from '../actions';

type Person={id:string;nome:string;cognome:string};
type Enrollment={id:string;persona_id:string;edizione_id:string;stato:string;iscritta_il:string;sort_cognome:string;sort_nome:string;riserva_autorizzata_il:string|null};
type Assignment={id:string;persona_id:string;ruolo:string;sort_cognome:string;sort_nome:string};
type Lesson={id:string;titolo:string;inizio:string;fine:string;piscina_id:string|null;esercizi:string|null;materiale:string|null};
type Certificate={stato_certificato:string;persona_id:string;scade_il:string;idoneita_verificata:boolean};
type Qualification={persona_id:string;titolo:string;scade_il:string|null};
const message:Record<string,string>={
 direttore:'L’istruttore responsabile non può essere iscritto come allievo dello stesso corso.',gia_iscritto:'Questo allievo ha già un’iscrizione a questa edizione.',
 creato:'Edizione creata. Ora puoi completare istruttori, iscrizioni e calendario.',salvato:'Edizione aggiornata.',
 deroga_autorizzata:'Deroga registrata nello storico senza modificare lo stato dell’iscrizione.',
 riserva_registrata:'Iscrizione con riserva registrata. Frequenza non abilitata.',iscritto:'Iscrizione aggiornata.',istruttore:'Assegnazione istruttore aggiornata.',lezione_creata:'Lezione e corsie salvate. Puoi completare la composizione dei moduli.',
 presenze_salvate:'Presenze salvate.',programma_salvato:'Programma associato al corso.',
 elimina_conferma:'Conferma esplicitamente la rimozione.',elimina_collegati:'Rimozione non consentita: il record è protetto o contiene dati collegati. Per una lezione o un corso puoi usare l’annullamento.',elimina_errore:'Impossibile rimuovere il corso. Verifica permessi e collegamenti.',
 vincolo:'Operazione non eseguita: controlla i duplicati o le autorizzazioni.',
 stato:'Operazione non consentita nello stato attuale del corso.',adesione:'Servono adesione attiva e tessera attiva non scaduta nella stessa stagione.',eliminato:'Elemento rimosso.',database:'Rimozione non riuscita.',
 iscrizione:'Impossibile salvare l’iscrizione: controlla i duplicati e i requisiti.',
 assegnazione:'Impossibile assegnare: potrebbe esserci già un responsabile o lo stesso istruttore.',
 qualifica:'L’istruttore selezionato non ha qualifiche registrate. Completa prima la sua scheda.',
 responsabile:'L’istruttore responsabile può essere sostituito dalla configurazione del corso.',
 lezione:'La lezione non è stata creata: verifica date, ora italiana, piscina e conflitti fra corsie.',
 presenze:'Presenze non salvate: verifica iscrizioni e autorizzazioni.',programma:'Scegli soltanto versioni approvate della stessa disciplina.',moduli:'Composizione non salvata. Verifica i moduli.',moduli_salvati:'Composizione della lezione salvata.'
};
function displayPerson(id:string,people:Map<string,Person>){const p=people.get(id);return p?`${p.cognome} ${p.nome}`:'Anagrafica non trovata';}
function Section({id,title,children}:{id:string;title:string;children:React.ReactNode}){return <section className="panel course-section" id={id}><h2>{title}</h2>{children}</section>;}

export default async function EditionDetail({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{msg?:string;lezione?:string;tab?:string;p?:string}>}){
 const {id}=await params;if(!UUID_RE.test(id))notFound();
 const {supabase}=await requireStaff();const p=singleSearchParams(await searchParams);
 const tab=courseTab(p.tab,p.msg,p.lezione),page=pageNumber(p.p),size=30;
 const today=romeDay(new Date().toISOString());
 const {data:ed,error:editionError}=await supabase.from('edizioni_corsi').select('id,corso_id,stagione_id,nome,inizio,fine,costo_corso,stato,note,programma_versione_id,direttore_id,duplicato_storico').eq('id',id).maybeSingle();
 if(editionError)return <Alert tone="danger">Impossibile leggere l’edizione. Riprova.</Alert>;
 if(!ed)notFound();
 const [{data:cat,error:catError},{data:season,error:seasonError},{data:enrollData,error:enrollError},{data:teacherData,error:teacherError},{data:lessonData,error:lessonError},
  {data:allPeople,error:peopleError},{data:qualifications,error:qualError},{data:pools,error:poolError},{data:lanes,error:laneError},{data:activeMemberships,error:eligibilityError},{data:programVersions,error:versionError}]=await Promise.all([
  supabase.from('corsi').select('id,nome,tipo,livello').eq('id',ed.corso_id).maybeSingle(),
  supabase.from('stagioni').select('nome,attiva').eq('id',ed.stagione_id).maybeSingle(),
  tutteLePagine((da,a)=>supabase.from('gest_elenco_iscrizioni_corsi').select('id,persona_id,edizione_id,stato,iscritta_il,sort_cognome,sort_nome,riserva_autorizzata_il').eq('edizione_id',id).order('sort_cognome').order('sort_nome').order('id').range(da,a)),
  tutteLePagine((da,a)=>supabase.from('gest_elenco_assegnazioni_istruttori').select('id,persona_id,ruolo,sort_cognome,sort_nome').eq('edizione_id',id).order('sort_cognome').order('sort_nome').order('id').range(da,a)),
  tutteLePagine((da,a)=>supabase.from('lezioni').select('id,titolo,inizio,fine,piscina_id,esercizi,materiale').eq('edizione_id',id).is('annullata_il',null).order('inizio',{ascending:true}).order('id').range(da,a)),
  tutteLePagine((da,a)=>supabase.from('persone').select('id,nome,cognome').order('cognome').order('nome').order('id').range(da,a)),
  ['istruttori','allievi','configurazione'].includes(tab)?tutteLePagine((da,a)=>supabase.from('qualifiche_istruttori').select('persona_id,titolo,scade_il').order('id').range(da,a)):{data:[],error:null},
  tab==='lezioni'?tutteLePagine((da,a)=>supabase.from('piscine').select('id,nome,orari_disponibili,limitazioni').order('nome').order('id').range(da,a)):{data:[],error:null},
  tab==='lezioni'?tutteLePagine((da,a)=>supabase.from('corsie').select('id,piscina_id,numero,note').order('id').range(da,a)):{data:[],error:null},
  tab==='allievi'?tutteLePagine((da,a)=>supabase.from('gest_soci_iscrivibili').select('persona_id,nome,cognome').eq('stagione_id',ed.stagione_id).order('cognome').order('nome').order('persona_id').range(da,a)):{data:[],error:null},
  tab==='didattica'?tutteLePagine((da,a)=>supabase.from('versioni_programmi').select('id,programma_id,versione,stato').eq('stato','approvato').order('id').range(da,a)):{data:[],error:null}
 ]);
 const enrollments=(enrollData??[]) as Enrollment[];const assignments=(teacherData??[]) as Assignment[];
 const deroghe=tab==='allievi'?await readCourseChunks(enrollments.map(x=>x.id),(ids,da,a)=>supabase.from('deroghe_iscrizioni_corsi').select('iscrizione_id,motivo,autorizzata_il').in('iscrizione_id',ids).order('iscrizione_id').range(da,a)):{data:[],error:null};
 const derogheByEnrollment=new Map((deroghe.data??[]).map(d=>[d.iscrizione_id,d]));
 const [{data:moduleCatalog,error:moduleError},{data:lessonModLinks,error:linkError},{data:prices}]=await Promise.all([
  tab==='lezioni'?tutteLePagine((da,a)=>supabase.from('moduli_didattici').select('id,tipo,codice,titolo,descrizione').order('pre_id').order('id').range(da,a)):{data:[],error:null},
  tab==='lezioni'?readCourseChunks((lessonData??[]).map(l=>l.id),(ids,da,a)=>supabase.from('lezione_moduli').select('lezione_id,modulo_id,ordine').in('lezione_id',ids).order('lezione_id').order('ordine').order('modulo_id').range(da,a)):{data:[],error:null},
  tab==='configurazione'?supabase.from('listino_corsi').select('importo').order('importo'):{data:[],error:null}
 ]);
 const lessons=(lessonData??[]) as Lesson[];const roster=[...enrollments,...assignments].map(r=>({id:r.persona_id,cognome:r.sort_cognome??'',nome:r.sort_nome??''}));
 const eligiblePeople:Person[]=(activeMemberships??[]).map(r=>({id:r.persona_id,nome:r.nome,cognome:r.cognome}));
 const people=[...new Map([...roster,...eligiblePeople,...((allPeople??[]) as Person[])].map(r=>[r.id,r])).values()].sort((a,b)=>a.cognome.localeCompare(b.cognome,'it')||a.nome.localeCompare(b.nome,'it'));
 const personById=new Map(people.map(person=>[person.id,person]));
 const instructors=(qualifications??[]) as Qualification[];const qualified=new Set(instructors.map(q=>q.persona_id));
 const currentIds=new Set(enrollments.map(e=>e.persona_id));const assignedIds=new Set(assignments.map(e=>e.persona_id));
 const activeIds=new Set((activeMemberships??[]).map(a=>a.persona_id));

 const byPerson=(a:{persona_id:string},b:{persona_id:string})=>displayPerson(a.persona_id,personById).localeCompare(displayPerson(b.persona_id,personById),'it');
 enrollments.sort(byPerson);assignments.sort(byPerson);
 const incompatibleLearnerIds=new Set(enrollments.filter(e=>['iscritto','in_attesa','concluso'].includes(e.stato)).map(e=>e.persona_id));
 const teacherCandidates=tab==='istruttori'?people.filter(person=>qualified.has(person.id)&&!assignedIds.has(person.id)&&!incompatibleLearnerIds.has(person.id)):[];
 const confirmed=enrollments.filter(x=>x.stato==='iscritto');
 const [certResult,membershipResult,cardResult,emergencyResult,programResult,versionDetail,patentResult,documentResult]=await Promise.all([
 tab==='allievi'?readCourseChunks(enrollments.map(x=>x.persona_id),(ids,da,a)=>supabase.from('stato_certificati').select('persona_id,scade_il,idoneita_verificata,stato_certificato').in('persona_id',ids).order('creato_il',{ascending:false}).order('id').range(da,a)):{data:[],error:null},
 tab==='allievi'?tutteLePagine((da,a)=>supabase.from('adesioni').select('id,persona_id,stato').eq('stagione_id',ed.stagione_id).order('id').range(da,a)):{data:[],error:null},
 tab==='allievi'?tutteLePagine((da,a)=>supabase.from('tesseramenti').select('id,adesione_id,stato,scade_il,emessa_il,adesioni!inner(stagione_id)').eq('adesioni.stagione_id',ed.stagione_id).order('id').range(da,a)):{data:[],error:null},
 tab==='allievi'?readCourseChunks([...enrollments.map(x=>x.persona_id),...eligiblePeople.map(x=>x.id)],(ids,da,a)=>supabase.from('contatti_emergenza').select('persona_id,nominativo,telefono').in('persona_id',ids).order('persona_id').range(da,a)):{data:[],error:null},
 tab==='didattica'?tutteLePagine((da,a)=>supabase.from('programmi_didattici').select('id,titolo,tipo').order('id').range(da,a)):{data:[],error:null},
 tab==='didattica'&&ed.programma_versione_id?supabase.from('versioni_programmi').select('id,programma_id,versione,stato,obiettivi,teoria,pratica,sequenza_lezioni,durata_ore,verifiche').eq('id',ed.programma_versione_id).maybeSingle():Promise.resolve({data:null,error:null}),
 tab==='brevetti'?supabase.from('brevetti_allievi').select('id,persona_id,titolo,ente,numero_brevetto,ottenuto_il,rilasciato_da_nome',{count:'exact'}).eq('edizione_id',id).order('ottenuto_il',{ascending:false}).order('id').range((page-1)*size,page*size-1):{data:[],error:null,count:null},
 tab==='stampe'?supabase.from('documenti').select('id,nome,categoria,caricato_il',{count:'exact'}).eq('edizione_id',id).order('caricato_il',{ascending:false}).order('id').range((page-1)*size,page*size-1):{data:[],error:null,count:null},
 ]);
 const certificateList=(certResult.data??[]) as Certificate[];
 const certificateByPerson=new Map<string,Certificate>();
 for(const cert of certificateList)if(!certificateByPerson.has(cert.persona_id))certificateByPerson.set(cert.persona_id,cert);
 const membershipByPerson=new Map((membershipResult.data??[]).map(x=>[x.persona_id,x]));
 const validCard=new Set((cardResult.data??[]).filter(c=>c.stato==='attiva'&&c.scade_il>=today&&(!c.emessa_il||c.emessa_il<=today)).map(c=>c.adesione_id));
 const emergencyByPerson=new Map((emergencyResult.data??[]).map(x=>[x.persona_id,x]));
 const requirementError=Boolean(eligibilityError||membershipResult.error||cardResult.error);
 const candidateRows=tab==='allievi'?people.map(person=>{const membership=membershipByPerson.get(person.id),emergency=emergencyByPerson.get(person.id);return {id:person.id,name:person.cognome+' '+person.nome,membership:membership?.stato??null,hasValidCard:Boolean(membership&&validCard.has(membership.id)),eligible:activeIds.has(person.id),alreadyEnrolled:currentIds.has(person.id),isDirector:person.id===ed.direttore_id,isInstructor:qualified.has(person.id),assignedToEdition:assignedIds.has(person.id),unavailable:requirementError||Boolean(enrollError||emergencyResult.error||qualError||teacherError),emergencyLoaded:activeIds.has(person.id)||currentIds.has(person.id),emergencyName:emergency?.nominativo,emergencyPhone:emergency?.telefono};}):[];
 const selected=p.lezione?lessons.find(l=>l.id===p.lezione):lessons[0];
 const attendanceResult=tab==='presenze'&&selected?await tutteLePagine((da,a)=>supabase.from('presenze').select('persona_id,presente').eq('lezione_id',selected.id).order('id').range(da,a)):{data:[],error:null};
 const registered=new Map((attendanceResult.data??[]).map(a=>[a.persona_id,a.presente]));
 const programNames=programResult.data;
 const matchingPrograms=(programVersions??[]).filter(v=>programNames?.some(q=>q.id===v.programma_id&&q.tipo===cat?.tipo));
 const program=versionDetail.data;
 const programDocuments=tab==='didattica'&&program?await tutteLePagine((da,a)=>supabase.from('documenti').select('id,nome,categoria').eq('programma_versione_id',program.id).order('id').range(da,a)):{data:[],error:null};
 const duplicate=ed.duplicato_storico?await supabase.rpc('cerca_corso_esistente',{p_tabella:'edizioni_corsi',p_dati:{corso_id:ed.corso_id,stagione_id:ed.stagione_id,nome:ed.nome,inizio:ed.inizio,fine:ed.fine}}):{data:null,error:null};
 const lessonIndex=p.lezione?lessons.findIndex(l=>l.id===p.lezione):-1;
 const lessonPage=tab==='lezioni'&&lessonIndex>=0&&!p.p?Math.floor(lessonIndex/size)+1:page;
 const visibleLessons=lessons.slice((lessonPage-1)*size,lessonPage*size);
 const activeLearners=enrollments.filter(x=>['iscritto','concluso'].includes(x.stato));
 const responsible=assignments.find(a=>a.ruolo==='responsabile');
 const mismatch=Boolean(responsible&&responsible.persona_id!==ed.direttore_id);
 const currentResponsibleId=responsible?.persona_id??ed.direttore_id??'';
 const responsibleCandidates=tab==='configurazione'?people.filter(t=>!incompatibleLearnerIds.has(t.id)&&(t.id===currentResponsibleId||(qualified.has(t.id)&&!assignedIds.has(t.id)))):[];
 const responsibleLabel=teacherError?'Non disponibile':responsible?displayPerson(responsible.persona_id,personById):currentResponsibleId?'Da confermare: '+displayPerson(currentResponsibleId,personById):'Da assegnare';
 const pagination=(count:number|null,label:string,current=page)=><Pagination page={current} size={size} count={count} label={label} href={next=>courseViewHref(id,tab)+'&p='+next}/>;
 const paged=<T,>(rows:T[])=>rows.slice((page-1)*size,page*size);
 const certState=(cert:Certificate)=>cert.stato_certificato==='valido'&&cert.scade_il>=today&&cert.scade_il<=shiftDay(today,30)?'in_scadenza':cert.stato_certificato;
 const personOptions=(rows:Person[])=>rows.map(t=>({value:t.id,label:t.cognome+' '+t.nome}));
 const canEdit=!['concluso','annullato'].includes(ed.stato);
 const {msg}=p;
 const upcoming=lessons.filter(l=>Date.parse(l.inizio)>=Date.now()).slice(0,5);
 return <>
 <CourseLegacyAnchor/>
 <Link href="/gestionale/corsi" className="back-link">← Torna ai corsi</Link>
 <PageHeader area="teaching" icon={courseDisciplineIcon(cat?.tipo)} marine eyebrow={'Scheda corso · '+(cat?courseName(cat.tipo,cat.livello):'Disciplina non disponibile')} title={ed.nome} description={(season?.nome??'Stagione non disponibile')+' · '+formatValue(ed.inizio)+' – '+formatValue(ed.fine)} actions={<><StatusBadge tone={ed.stato==='annullato'?'danger':statusTone(ed.stato)}>{ed.stato}</StatusBadge><ButtonLink href={`/comunicazioni/corsi/${id}`} variant="secondary">Scrivi ai corsisti</ButtonLink></>}/>
 <section className="sc-card sc-course-staff-summary" aria-label="Staff didattico"><p><strong>Istruttore responsabile:</strong> {responsibleLabel}</p><p><strong>Aiuto-istruttori:</strong> {teacherError?'Non disponibile':assignments.filter(a=>a.ruolo==='aiuto').map(a=>displayPerson(a.persona_id,personById)).join(', ')||'Nessuna assegnazione'}</p></section>
 {msg&&Object.hasOwn(message,msg)&&<p role="status" className={`notice ${['eliminato','creato','salvato','iscritto','riserva_registrata','deroga_autorizzata','istruttore','lezione_creata','presenze_salvate','programma_salvato','moduli_salvati'].includes(msg)?'success':'warning'}`}>{message[msg]}</p>}
 {(deroghe.error||catError||seasonError||enrollError||teacherError||lessonError||peopleError||qualError||poolError||laneError||requirementError||certResult.error||emergencyResult.error||moduleError||linkError||versionError||programResult.error||versionDetail.error||programDocuments.error||duplicate.error||attendanceResult.error||patentResult.error||documentResult.error)&&<Alert tone="warning">Alcuni dati non sono disponibili. Non interpretare un dato mancante come assenza di registrazioni.</Alert>}
 {ed.duplicato_storico&&<Alert tone="warning" title="Duplicato storico da verificare">Confronta l’edizione con gli altri corsi prima di modificare. Nessuna eliminazione automatica. {typeof duplicate.data==='string'&&UUID_RE.test(duplicate.data)&&duplicate.data!==id&&<Link href={courseViewHref(duplicate.data,'configurazione')}>Confronta l’edizione di riferimento</Link>}</Alert>}
 {!teacherError&&!responsible&&<Alert tone="warning" title="Istruttore responsabile mancante">Assegna o conferma l’istruttore responsabile nella configurazione del corso.</Alert>}
 {!teacherError&&mismatch&&canEdit&&<Alert tone="warning" title="Incarico storico da confermare">Apri Modifica configurazione e conferma l’istruttore responsabile. L’incarico sarà aggiornato in un solo salvataggio.</Alert>}
 <nav className="sc-secretariat-tabs sc-course-tabs" aria-label="Sezioni del corso">{courseTabs.map(([key,label])=><Link key={key} href={courseViewHref(id,key,undefined,key==='presenze'?selected?.id:undefined)} aria-current={tab===key?'page':undefined}>{label}</Link>)}</nav>
 {tab==='panoramica'&&<><div className="sc-metrics"><Link href={courseViewHref(id,'allievi')} className="sc-metric-link"><MetricCard area="secretariat" icon="users" label="Allievi iscritti" value={enrollError?'—':confirmed.length} note={enrollError?'Conteggio non disponibile':undefined}/></Link><Link href={courseViewHref(id,'allievi')} className="sc-metric-link"><MetricCard area="equipment" icon="clock" label="Richieste in attesa" value={enrollError?'—':enrollments.filter(x=>x.stato==='in_attesa').length}/></Link><Link href={courseViewHref(id,'istruttori')} className="sc-metric-link"><MetricCard area="teaching" icon="users" label="Istruttori assegnati" value={teacherError?'—':assignments.length}/></Link><Link href={courseViewHref(id,'lezioni')} className="sc-metric-link"><MetricCard area="calendar" icon="calendar" label="Lezioni non annullate" value={lessonError?'—':lessons.length}/></Link></div><section className="sc-card"><h2>Azioni rapide</h2><div className="sc-quick-actions sc-course-shortcuts"><QuickActionLink area="secretariat" icon="users" href={courseViewHref(id,'allievi')}>Gestisci allievi</QuickActionLink><QuickActionLink area="teaching" icon="calendar" href={courseViewHref(id,'lezioni')}>Programma lezione</QuickActionLink><QuickActionLink area="calendar" icon="clipboard" href={courseViewHref(id,'presenze')}>Registro presenze</QuickActionLink><QuickActionLink area="secretariat" icon="settings" href={courseViewHref(id,'configurazione')}>Configura edizione</QuickActionLink></div></section><section className="sc-card sc-upcoming-lessons"><div className="sc-course-section-heading"><h2>Prossime lezioni</h2><Link href="/gestionale/calendario-visivo">Vai al calendario</Link></div>{lessonError?<Alert tone="warning">Calendario non disponibile.</Alert>:upcoming.length?<ul>{upcoming.map(l=><li key={l.id}><div><strong>{l.titolo}</strong><p>{formatRome(l.inizio)} – {formatRome(l.fine)}</p></div><Link href={courseViewHref(id,'lezioni',undefined,l.id)}>Apri lezione</Link></li>)}</ul>:<p className="muted">Nessuna lezione futura programmata.</p>}<ButtonLink href={courseViewHref(id,'lezioni')} variant="secondary">Tutte le lezioni</ButtonLink></section></>}
 <div className="course-sections sc-secretariat-section">
   {tab==='configurazione'&&<Section id="configurazione" title="Configurazione dell'edizione"><div className="sc-course-content"><div><strong>Nome</strong><p>{ed.nome}</p></div><div><strong>Costo</strong><p>{ed.costo_corso===null?'Non indicato':Number(ed.costo_corso).toLocaleString('it-IT',{style:'currency',currency:'EUR'})}</p></div><div><strong>Note</strong><p>{ed.note??'Non indicate'}</p></div><div><strong>Disciplina</strong><p>{cat?courseName(cat.tipo,cat.livello):'Non disponibile'}</p></div><div><strong>Stagione</strong><p>{season?.nome??'Non disponibile'}</p></div><div><strong>Inizio</strong><p>{formatValue(ed.inizio)}</p></div><div><strong>Fine</strong><p>{formatValue(ed.fine)}</p></div></div><p className="tiny muted">I dati di catalogo, stagione e periodo sono di sola lettura in questa scheda; la modifica avanzata mantiene i vincoli esistenti.</p>{!peopleError&&!enrollError&&!teacherError&&!qualError&&<Drawer title="Modifica configurazione" trigger="Modifica configurazione" primary><EditForm action={updateEdition} className="stack"><input type="hidden" name="edizione_id" value={id}/>
    <input type="hidden" name="direttore_atteso" value={ed.direttore_id??''}/><input type="hidden" name="stato_atteso" value={ed.stato}/><div className="form-grid"><div className="sc-field"><label htmlFor="edit-direttore">Istruttore responsabile</label>{canEdit?<SearchableSelect id="edit-direttore" name="direttore_id" required value={currentResponsibleId} label="Istruttore responsabile" options={personOptions(responsibleCandidates)}/>:<><input type="hidden" name="direttore_id" value={ed.direttore_id??''}/><p>{responsibleLabel}</p></>}</div><label>Nome edizione<input name="nome" maxLength={160} required defaultValue={ed.nome}/></label><label>Stato<select name="stato" defaultValue={ed.stato}>{COURSE_STATES.map(s=><option key={s} value={s}>{s}</option>)}</select></label>
    </div>
    <label>Costo del corso (€)<input name="costo_corso" type="number" list="listino-edit" step="0.01" min="0" defaultValue={ed.costo_corso??''}/></label><datalist id="listino-edit">{prices?.map(p=><option key={p.importo} value={p.importo}/>)}</datalist>
    <details open={Boolean(ed.note)||undefined}><summary>Note (facoltative)</summary><label>Note<textarea name="note" maxLength={2000} rows={2} defaultValue={ed.note??''}/></label></details>
    <div className="actions"><button className="button">Salva modifiche</button><Link className="button ghost" href={`/gestionale/moduli/edizioni?edit=${id}`}>Date e altri dati</Link><CancelEditButton/></div>
    <p className="tiny muted">Conclusione e annullamento bloccano le nuove iscrizioni dalla scheda guidata.</p>
   </EditForm></Drawer>}
   <ConfirmDialog title={'Rimuovi edizione · '+ed.nome} trigger="Rimuovi edizione"><ActionForm action={deleteEdition} className="stack">
    <input type="hidden" name="edizione_id" value={id}/><p>La rimozione è definitiva. Se l’edizione è annullata e non ha iscrizioni, lezioni, brevetti, documenti o prestiti collegati, vengono rimossi anche gli incarichi didattici della sola edizione. Negli altri casi i vincoli proteggono lo storico.</p>
    <label><input type="checkbox" name="conferma" required/> Confermo la rimozione di {ed.nome}</label><button type="submit" className="button danger">Rimuovi</button>
   </ActionForm></ConfirmDialog></Section>}
   {tab==='istruttori'&&<Section id="istruttori" title="Istruttori"><p><strong>Istruttore responsabile:</strong> {responsibleLabel}</p>{canEdit&&<ButtonLink href={courseViewHref(id,'configurazione')} variant="secondary">Modifica istruttore responsabile</ButtonLink>}
    <div className="course-list">{assignments.filter(a=>a.ruolo==='aiuto').map(a=><div key={a.id} className="course-list-row"><div><strong>{displayPerson(a.persona_id,personById)}</strong><p className="tiny muted">Aiuto istruttore</p><ul>{instructors.filter(q=>q.persona_id===a.persona_id).map((q,i)=><li key={i}>{q.titolo} · {q.scade_il?(q.scade_il<today?'Scaduta il ':'Scadenza ')+formatValue(q.scade_il):'Scadenza non indicata'}</li>)}</ul>{!instructors.some(q=>q.persona_id===a.persona_id)&&<p>{qualError?'Qualifiche non disponibili':'Qualifiche non acquisite'}</p>}</div>
    {a.ruolo==='aiuto'&&<ConfirmDialog title={'Rimuovi incarico · '+displayPerson(a.persona_id,personById)} trigger="Rimuovi incarico"><ActionForm action={removeInstructor}><input type="hidden" name="edizione_id" value={id}/><input type="hidden" name="assegnazione_id" value={a.id}/><label><input type="checkbox" name="conferma" required/> Confermo la rimozione</label><button className="button danger" type="submit">Rimuovi</button></ActionForm></ConfirmDialog>}</div>)}
    {!teacherError&&!assignments.some(a=>a.ruolo==='aiuto')&&<p className="muted">Nessun aiuto istruttore assegnato.</p>}</div>
    {canEdit&&!qualError&&!peopleError&&!teacherError&&<Drawer title="Aggiungi aiuto istruttore" trigger="Aggiungi aiuto istruttore" primary><EditForm className="stack" action={addInstructor}><input type="hidden" name="edizione_id" value={id}/><div className="sc-field"><label htmlFor="add-instructor">Istruttore con qualifica registrata</label><SearchableSelect id="add-instructor" name="persona_id" label="Istruttore" required options={personOptions(teacherCandidates.filter(p=>p.id!==currentResponsibleId))}/></div>
    <input type="hidden" name="ruolo" value="aiuto"/><button className="button" disabled={!teacherCandidates.some(p=>p.id!==currentResponsibleId)}>Assegna</button></EditForm></Drawer>}
    <p className="tiny muted">È ammesso un solo istruttore responsabile per edizione. La presenza di una qualifica in archivio non equivale alla verifica dell'abilitazione richiesta per la disciplina: confermala prima dell'assegnazione. <Link href="/gestionale/moduli/qualifiche">Gestisci qualifiche</Link>.</p>
   </Section>}
   {tab==='allievi'&&<Section id="allievi" title="Iscrizioni e allievi"><p className="muted tiny">Puoi iscrivere soltanto soci con adesione attiva e tessera valida per questa stagione. Gli istruttori sono esclusi dalla selezione ordinaria; lo staff può autorizzare una deroga motivata anche per un’altra edizione della stessa disciplina, purché l’istruttore non faccia parte dello staff di quell’edizione.</p>
    {deroghe.error&&<Alert tone="warning">Registro deroghe non disponibile. Non è possibile verificare le autorizzazioni.</Alert>}
    <DataTable label="Allievi del corso" mobileCards><thead role="rowgroup"><tr role="row">{['Allievo','Stato iscrizione','Adesione','Tesseramento','Certificato','Emergenza','Azioni'].map(l=><th key={l} role="columnheader" scope="col">{l}</th>)}</tr></thead><tbody role="rowgroup">
    {paged(enrollments).map(i=>{const cert=certificateByPerson.get(i.persona_id),membership=membershipByPerson.get(i.persona_id),contact=emergencyByPerson.get(i.persona_id),deroga=derogheByEnrollment.get(i.id),incompatibile=assignedIds.has(i.persona_id)||i.persona_id===ed.direttore_id;return <tr key={i.id} role="row">
     <td role="cell" data-label="Allievo"><Link href={'/gestionale/soci/'+i.persona_id}>{displayPerson(i.persona_id,personById)}</Link>{deroga?<details><summary>Deroga istruttore autorizzata</summary><p>{deroga.motivo}</p><p className="tiny muted">Registrata il {formatRome(deroga.autorizzata_il)}</p></details>:qualified.has(i.persona_id)&&<p className="tiny muted">{deroghe.error?'Istruttore · deroga non verificabile':i.stato==='concluso'?'Istruttore · iscrizione storica':'Istruttore · deroga non registrata'}</p>}{incompatibile&&['iscritto','in_attesa','concluso'].includes(i.stato)&&<p className="notice warning">Incarico nella stessa edizione: verifica incompatibilità.</p>}</td><td role="cell" data-label="Iscrizione"><StatusBadge tone={statusTone(i.stato)}>{i.stato==='in_attesa'&&i.riserva_autorizzata_il?'Con riserva':i.stato.replaceAll('_',' ')}</StatusBadge>{i.stato==='in_attesa'&&i.riserva_autorizzata_il&&<p className="tiny muted">Frequenza non abilitata</p>}</td><td role="cell" data-label="Adesione">{membershipResult.error?'Non disponibile':membership?membership.stato.replaceAll('_',' '):'Non acquisita'}</td><td role="cell" data-label="Tesseramento">{cardResult.error?'Non disponibile':membership&&validCard.has(membership.id)?'Attivo e valido':'Mancante o non valido'}<p className="tiny muted">{requirementError?'Requisiti non verificabili':activeIds.has(i.persona_id)?'Requisiti attuali soddisfatti':'Requisiti attuali non soddisfatti'}</p></td><td role="cell" data-label="Certificato">{certResult.error?'Non disponibile':cert?statoSingolo(certState(cert))+' · '+formatValue(cert.scade_il):'Documento mancante'}</td><td role="cell" data-label="Emergenza">{emergencyResult.error?'Non disponibile':contact?contact.nominativo+' · '+contact.telefono:'Non acquisito'}</td><td role="cell" data-label="Azioni"><div className="sc-row-actions"><Drawer title={'Stato iscrizione · '+displayPerson(i.persona_id,personById)} trigger="Cambia stato"><EditForm action={updateEnrollment} className="course-state-form"><input type="hidden" name="edizione_id" value={id}/><input type="hidden" name="iscrizione_id" value={i.id}/><input type="hidden" name="stato_atteso" value={i.stato}/><select name="stato" defaultValue={i.stato} aria-label={`Stato iscrizione ${displayPerson(i.persona_id,personById)}`}>{ENROLLMENT_STATES.map(s=><option key={s} value={s} disabled={s!==i.stato&&['in_attesa','iscritto'].includes(s)&&(!canEdit||requirementError||incompatibile||!activeIds.has(i.persona_id)||Boolean(qualified.has(i.persona_id)&&!deroga))||i.stato==='concluso'&&s!=='concluso'||Boolean(i.riserva_autorizzata_il&&s!==i.stato&&!['ritirato','respinto'].includes(s))}>{s.replaceAll('_',' ')}</option>)}</select><button className="button ghost" >Salva</button></EditForm></Drawer>{canEdit&&!qualError&&!teacherError&&!deroghe.error&&qualified.has(i.persona_id)&&!deroga&&!incompatibile&&i.stato!=='concluso'&&<Drawer title="Autorizza deroga istruttore" trigger="Autorizza deroga"><EditForm action={authorizeInstructorEnrollment} className="stack"><input type="hidden" name="edizione_id" value={id}/><input type="hidden" name="iscrizione_id" value={i.id}/><p>Registra oggi la motivazione didattica per questa iscrizione. Lo stato e la data originari non cambiano.</p><label className="check-label"><input type="checkbox" name="deroga_istruttore" required/>Confermo l’iscrizione in deroga</label><label>Motivazione<textarea name="deroga_motivo" required minLength={5} maxLength={500}/></label><button className="button">Registra deroga</button></EditForm></Drawer>}<Link href={`/gestionale/soci/${i.persona_id}`}>Scheda socio</Link><Link href={`/gestionale/moduli/iscrizioni?edit=${i.id}`}>Modifica iscrizione</Link></div></td>
     </tr>;})}
    {!enrollError&&!enrollments.length&&<tr><td colSpan={7} className="empty-cell">Nessuna iscrizione registrata.</td></tr>}
    </tbody></DataTable>{pagination(enrollError?null:enrollments.length,'iscrizioni')}
 {canEdit&&!enrollError&&!peopleError&&!requirementError&&!qualError&&!teacherError&&!deroghe.error&&<Drawer title="Iscrivi allievo" trigger="Iscrivi allievo" primary><EditForm action={addEnrollment} className="stack"><input type="hidden" name="edizione_id" value={id}/><CourseStudentPicker people={candidateRows}/></EditForm></Drawer>}
 <p className="tiny muted">Lo stato storico dell’iscrizione resta distinto dai requisiti attuali. La scadenza del certificato è un’indicazione amministrativa, non un giudizio di idoneità didattica.</p>
   </Section>}
   {tab==='didattica'&&<Section id="didattica" title="Programma didattico"><p className="muted tiny">Puoi collegare soltanto una versione approvata della stessa disciplina. Le versioni approvate sono protette dalle modifiche.</p>
    <div className="sc-card"><h3>{program?((programNames??[]).find(x=>x.id===program.programma_id)?.titolo??'Programma')+' · v'+program.versione:ed.programma_versione_id?'Versione associata non disponibile':'Nessun programma associato'}</h3>{program&&<><StatusBadge tone={statusTone(program.stato)}>{program.stato}</StatusBadge><div className="sc-course-content">{[['Obiettivi',program.obiettivi],['Teoria',program.teoria],['Pratica',program.pratica],['Sequenza lezioni',program.sequenza_lezioni],['Durata (ore)',program.durata_ore],['Verifiche',program.verifiche]].map(([label,value])=><div key={String(label)}><strong>{label}</strong><p>{value??'Non indicato'}</p></div>)}</div></>}</div>{!versionError&&!programResult.error&&!versionDetail.error&&!catError&&<Drawer title="Associa versione approvata" trigger="Associa programma"><EditForm action={setCourseProgram} className="stack"><input type="hidden" name="edizione_id" value={id}/><label>Versione approvata<select name="programma_versione_id" defaultValue={ed.programma_versione_id??''}><option value="">Nessun programma associato</option>{ed.programma_versione_id&&!matchingPrograms.some(v=>v.id===ed.programma_versione_id)&&<option value={ed.programma_versione_id}>Versione attuale non selezionabile per nuove associazioni</option>}{matchingPrograms.map(v=><option key={v.id} value={v.id}>{programNames?.find(x=>x.id===v.programma_id)?.titolo??'Programma'} · v{v.versione}</option>)}</select></label><button className="button">Salva programma</button></EditForm></Drawer>}
    <h3>Materiali della versione associata</h3>{programDocuments.error?<Alert tone="warning">Materiali non disponibili.</Alert>:programDocuments.data?.length?<ul>{programDocuments.data.map(doc=><li key={doc.id}><Link href={'/documenti/'+doc.id}>{doc.nome}</Link> · {doc.categoria}</li>)}</ul>:<p>Nessun materiale documentale collegato.</p>}<div className="buttons"><Link href="/gestionale/moduli/programmi">Programmi</Link><Link href="/gestionale/moduli/versioni">Versioni</Link><Link href="/gestionale/programmi-didattici">Archivio moduli</Link><Link href={courseViewHref(id,'lezioni')}>Moduli ed esercizi delle lezioni</Link></div>
   </Section>}
   {tab==='lezioni'&&<Section id="lezioni" title="Calendario e nuove lezioni">
    <div className="course-list">{visibleLessons.map(l=><div className="course-list-row" key={l.id}><div><strong>{l.titolo}</strong><p className="tiny muted">{formatRome(l.inizio)} – {formatRome(l.fine)}{l.piscina_id?` · ${pools?.find(x=>x.id===l.piscina_id)?.nome??'Piscina'}`:''}</p></div><div className="buttons"><Link href={`/gestionale/calendario-visivo/${l.id}`}>Modifica calendario</Link><Link href={courseViewHref(id,'presenze',undefined,l.id)}>Presenze</Link><Drawer title={'Moduli · '+l.titolo} trigger="Componi moduli" initialOpen={msg==='lezione_creata'&&p.lezione===l.id&&!moduleError&&!linkError}><h3>Esercizi</h3><p className="sc-prewrap">{l.esercizi??'Non indicati'}</p><h3>Materiale necessario</h3><p className="sc-prewrap">{l.materiale??'Non indicato'}</p>{!moduleError&&!linkError&&<LessonComposer edizioneId={id} lezioneId={l.id} moduli={moduleCatalog??[]} initial={(lessonModLinks??[]).filter(x=>x.lezione_id===l.id).sort((a,b)=>a.ordine-b.ordine).map(x=>x.modulo_id)}/>}</Drawer></div></div>)}
    {!lessonError&&!lessons.length&&<p className="muted">Nessuna lezione pianificata.</p>}</div>
 {pagination(lessonError?null:lessons.length,'lezioni',lessonPage)}
 {canEdit&&!poolError&&!laneError&&<Drawer title="Nuova lezione" trigger="Nuova lezione" primary><EditForm action={createLesson} className="stack"><input type="hidden" name="edizione_id" value={id}/><label>Titolo<input name="titolo" maxLength={160} required/></label><div className="form-grid"><label>Inizio (ora italiana)<input name="inizio" type="datetime-local" required/></label><label>Fine (ora italiana)<input name="fine" type="datetime-local" required/></label></div><CourseLessonFields pools={pools??[]} lanes={lanes??[]}/><p className="tiny muted">Fuso Europe/Rome. Eventuali conflitti di corsia annullano l’intera operazione.</p></EditForm></Drawer>}
    <div className="buttons"><Link href="/gestionale/moduli/calendario">Modifica avanzata lezioni</Link><Link href="/gestionale/moduli/prenotazioni">Gestisci prenotazioni</Link></div>
   </Section>}
   {tab==='stampe'&&<Section id="stampe" title="Documenti e stampe">
 <ButtonLink href={`/gestionale/corsi/${id}/stampe?tipo=programma`}>Scarica programma completo PDF</ButtonLink>
 <h3>Registri delle lezioni</h3>{lessons.map(l=><div className="course-list-row" key={l.id}><div><strong>{l.titolo}</strong><p>{formatRome(l.inizio)}</p></div><div className="buttons"><a href={`/gestionale/corsi/${id}/stampe?tipo=piscina&lezione=${l.id}`}>Registro Piscina PDF</a><a href={`/gestionale/corsi/${id}/stampe?tipo=teoria&lezione=${l.id}`}>Registro Teoria PDF</a></div></div>)}
 <h3>Documenti associati all’edizione</h3>{documentResult.error?<Alert tone="warning">Documenti non disponibili.</Alert>:documentResult.data?.length?<ul>{documentResult.data.map(d=><li key={d.id}><Link href={'/documenti/'+d.id}>{d.nome}</Link> · {d.categoria}</li>)}</ul>:<p>Nessun documento associato.</p>}{pagination(documentResult.error?null:documentResult.count,'documenti')}
 </Section>}
 {tab==='brevetti'&&<Section id="brevetti" title="Brevetti rilasciati"><p>Al rilascio viene registrato l’istruttore responsabile. I brevetti già rilasciati conservano il nominativo originale.</p><ButtonLink href={'/gestionale/moduli/brevetti?edizione='+id+'&nuovo=1'}>Registra brevetto</ButtonLink>{patentResult.error?<Alert tone="warning">Brevetti non disponibili.</Alert>:patentResult.data?.length?<DataTable label="Brevetti rilasciati"><thead><tr><th>Allievo</th><th>Brevetto</th><th>Data</th><th>Istruttore responsabile al rilascio</th><th>Azioni</th></tr></thead><tbody>{patentResult.data.map(b=><tr key={b.id}><td><Link href={'/gestionale/soci/'+b.persona_id}>{displayPerson(b.persona_id,personById)}</Link></td><td>{b.titolo} · {b.ente??'—'}</td><td>{formatValue(b.ottenuto_il)}</td><td>{b.rilasciato_da_nome??'Non acquisito'}</td><td><Link href={'/gestionale/moduli/brevetti?edit='+b.id+'&edizione='+id}>Apri brevetto</Link></td></tr>)}</tbody></DataTable>:<p>Nessun brevetto registrato per questa edizione.</p>}{pagination(patentResult.error?null:patentResult.count,'brevetti')}</Section>}
   {tab==='presenze'&&<Section id="presenze" title="Registro presenze">
    {!selected?<p className="muted">{lessonError?'Lezioni non disponibili.':p.lezione?'Lezione non disponibile o annullata. Seleziona un’altra lezione.':'Crea una lezione per iniziare a registrare le presenze.'} {p.lezione&&<Link href={courseViewHref(id,'presenze')}>Seleziona lezione</Link>}</p>:<>
     <form method="get" className="course-lesson-picker"><input type="hidden" name="tab" value="presenze"/><label>Seleziona lezione<select name="lezione" defaultValue={selected.id}>{lessons.map(l=><option key={l.id} value={l.id}>{formatRome(l.inizio)} · {l.titolo}</option>)}</select></label><button className="button ghost" formAction={`/gestionale/corsi/${id}`}>Apri registro</button></form>
     <EditForm key={selected.id+'-'+page} action={recordClassAttendance} className="stack"><input type="hidden" name="edizione_id" value={id}/><input type="hidden" name="lezione_id" value={selected.id}/><input type="hidden" name="pagina" value={page}/>
      <div className="panel table-panel"><table><thead><tr><th>Allievo</th><th>Presenza</th></tr></thead><tbody>
       {paged(activeLearners).map(e=><tr key={e.id}><td>{displayPerson(e.persona_id,personById)}</td><td><select name={`pres_${e.persona_id}`} defaultValue={registered.get(e.persona_id)===true?'si':registered.get(e.persona_id)===false?'no':''} aria-label={`Presenza ${displayPerson(e.persona_id,personById)}`}>
        <option value="" disabled={typeof registered.get(e.persona_id)==='boolean'}>Da registrare</option><option value="si">Presente</option><option value="no">Assente</option></select></td></tr>)}
       {!activeLearners.length&&<tr><td colSpan={2} className="empty-cell">Nessun allievo confermato.</td></tr>}
      </tbody></table></div><button className="button" disabled={Boolean(attendanceResult.error||enrollError)}>Salva presenze</button>
     </EditForm><Pagination page={page} size={size} count={enrollError?null:activeLearners.length} label="allievi" href={next=>courseViewHref(id,'presenze',undefined,selected.id)+'&p='+next}/></>}
    <p className="tiny muted">Solo gli allievi iscritti o che hanno concluso il corso possono essere registrati. Salva ogni pagina del registro prima di cambiare pagina. Le presenze già registrate possono essere corrette; una scelta vuota non cancella i dati. Le note individuali sono disponibili nel modulo presenze avanzato.</p>
   </Section>}
  </div>
  {tab==='cronologia'&&<Cronologia tipo="corso" id={id} expanded/>}

 </>;
}
