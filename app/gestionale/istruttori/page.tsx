import Link from 'next/link';
import {Alert,ButtonLink,EmptyState,MetricCard,PageHeader,StatusBadge} from '@/components/ui/Primitives';
import {DataTable,FilterBar,Pagination,SearchBar} from '@/components/ui/DataTable';
import {requireStaffForRender as requireStaff} from '@/lib/security';
import {tutteLePagine} from '@/lib/pagine';
import {pageNumber,singleSearchParams} from '@/lib/module-ui';
import {formatValue} from '@/lib/format';
import {romeDay,shiftDay} from '@/lib/calendar-tools';
import {statusTone} from '@/lib/secretariat';

type Assignment={id:string;persona_id:string;edizione_id:string;ruolo:'responsabile'|'aiuto';sort_nome:string;sort_cognome:string};
type Qualification={id:string;persona_id:string;titolo:string;ente:string|null;numero_brevetto:string|null;conseguito_il:string|null;scade_il:string|null};
type Edition={id:string;nome:string;stato:string;inizio:string;fine:string};
const size=30;
function expiry(date:string|null,today:string,limit:string):{label:string;tone:'success'|'warning'|'danger'|'neutral'}{
 if(!date)return {label:'Senza scadenza',tone:'neutral'};
 if(date<today)return {label:'Scaduta il '+formatValue(date),tone:'danger'};
 if(date<=limit)return {label:'In scadenza il '+formatValue(date),tone:'warning'};
 return {label:'Valida fino al '+formatValue(date),tone:'success'};
}
export default async function Instructors({searchParams}:{searchParams:Promise<{q?:string;p?:string;scadenza?:string}>}){
 const {supabase}=await requireStaff();const params=singleSearchParams(await searchParams);
 const q=(params.q??'').trim().slice(0,70),page=pageNumber(params.p),filter=['scadute','in_scadenza'].includes(params.scadenza??'')?params.scadenza:'';
 const today=romeDay(new Date().toISOString()),limit=shiftDay(today,60);
 const [assignmentResult,qualificationResult]=await Promise.all([
  tutteLePagine((from,to)=>supabase.from('gest_elenco_assegnazioni_istruttori').select('id,persona_id,edizione_id,ruolo,sort_nome,sort_cognome').order('sort_cognome').order('sort_nome').order('id').range(from,to)),
  tutteLePagine((from,to)=>supabase.from('qualifiche_istruttori').select('id,persona_id,titolo,ente,numero_brevetto,conseguito_il,scade_il').order('persona_id').order('scade_il').order('id').range(from,to))
 ]);
 const assignments=(assignmentResult.data??[]) as Assignment[],qualifications=(qualificationResult.data??[]) as Qualification[];
 const ids=[...new Set([...assignments.map(a=>a.persona_id),...qualifications.map(q=>q.persona_id)])];
 const editionIds=[...new Set(assignments.map(a=>a.edizione_id))];
 const [{data:peopleData,error:peopleError},{data:editionData,error:editionError}]=await Promise.all([
  ids.length?supabase.from('persone').select('id,nome,cognome').in('id',ids):Promise.resolve({data:[],error:null}),
  editionIds.length?supabase.from('edizioni_corsi').select('id,nome,stato,inizio,fine').in('id',editionIds):Promise.resolve({data:[],error:null})
 ]);
 const failed=Boolean(assignmentResult.error||qualificationResult.error||peopleError||editionError);
 const people=new Map((peopleData??[]).map(p=>[p.id,p])),editions=new Map((editionData??[]).map(e=>[e.id,e]) as [string,Edition][]);
 const nameOf=(id:string)=>{const person=people.get(id),assigned=assignments.find(a=>a.persona_id===id);return person?`${person.cognome} ${person.nome}`:assigned?`${assigned.sort_cognome} ${assigned.sort_nome}`:'Anagrafica non disponibile';};
 const rows=ids.map(personaId=>({personaId,name:nameOf(personaId),qualifications:qualifications.filter(q=>q.persona_id===personaId),assignments:assignments.filter(a=>a.persona_id===personaId)})).sort((a,b)=>a.name.localeCompare(b.name,'it'));
 const normalized=q.toLocaleLowerCase('it');
 const filtered=rows.filter(row=>{
  const textMatch=!normalized||[row.name,...row.qualifications.map(q=>[q.titolo,q.ente,q.numero_brevetto].filter(Boolean).join(' ')),...row.assignments.map(a=>editions.get(a.edizione_id)?.nome??'')].join(' ').toLocaleLowerCase('it').includes(normalized);
  const expiryMatch=!filter||row.qualifications.some(q=>filter==='scadute'?Boolean(q.scade_il&&q.scade_il<today):Boolean(q.scade_il&&q.scade_il>=today&&q.scade_il<=limit));
  return textMatch&&expiryMatch;
 });
 const visible=filtered.slice((page-1)*size,page*size);
 const pageHref=(target:number)=>'/gestionale/istruttori?'+new URLSearchParams({q,scadenza:filter??'',p:String(target)}).toString();
 return <>
 <PageHeader area="teaching" icon="users" marine eyebrow="Corsi e didattica" title="Istruttori" description="Anagrafiche, qualifiche, scadenze e assegnazioni ai corsi in un’unica vista operativa." actions={<><ButtonLink href="/gestionale/moduli/qualifiche?nuovo=1" icon="plus">Nuova qualifica</ButtonLink><ButtonLink href="/gestionale/moduli/istruttori?nuovo=1" variant="secondary">Nuova assegnazione</ButtonLink></>}/>
 <div className="sc-metrics"><MetricCard area="teaching" icon="users" label="Istruttori con qualifiche o incarichi" value={failed?'—':rows.length}/><MetricCard area="secretariat" icon="clipboard" label="Incarichi da istruttore responsabile" value={failed?'—':assignments.filter(a=>a.ruolo==='responsabile').length}/><MetricCard area="calendar" icon="clock" label="Qualifiche in scadenza entro 60 giorni" value={failed?'—':qualifications.filter(q=>q.scade_il&&q.scade_il>=today&&q.scade_il<=limit).length}/><MetricCard area="event" icon="warning" label="Qualifiche scadute" value={failed?'—':qualifications.filter(q=>q.scade_il&&q.scade_il<today).length}/></div>
 <section className="sc-card"><h2>Operatività collegata</h2><div className="sc-quick-actions"><Link className="sc-quick-action sc-area-teaching" href="/gestionale/corsi">Gestione corsi</Link><Link className="sc-quick-action sc-area-teaching" href="/gestionale/modelli-corsi">Modelli Corsi FIPSAS</Link><Link className="sc-quick-action sc-area-documents" href="/documenti">Archivio documenti</Link></div><p className="tiny muted">«Istruttore responsabile» è la dicitura operativa del ruolo didattico interno «responsabile»; non modifica i ruoli o i permessi degli account.</p></section>
 <FilterBar><SearchBar query={q} placeholder="Cerca istruttore, qualifica o corso" resetHref="/gestionale/istruttori"><label>Scadenza qualifiche<select name="scadenza" defaultValue={filter}><option value="">Tutte</option><option value="in_scadenza">Entro 60 giorni</option><option value="scadute">Scadute</option></select></label></SearchBar></FilterBar>
 {failed?<Alert tone="danger" announce>Impossibile leggere integralmente istruttori, qualifiche o assegnazioni. Riprova.</Alert>:visible.length?<DataTable label="Istruttori, qualifiche e corsi" mobileCards><thead><tr><th scope="col">Istruttore</th><th scope="col">Qualifiche e scadenze</th><th scope="col">Corsi e autorizzazioni didattiche</th><th scope="col">Azioni</th></tr></thead><tbody>{visible.map(row=><tr key={row.personaId}><td data-label="Istruttore"><Link href={'/gestionale/soci/'+row.personaId+'?tab=istruttore'}><strong>{row.name}</strong></Link></td><td data-label="Qualifiche e scadenze">{row.qualifications.length?<ul>{row.qualifications.map(q=>{const state=expiry(q.scade_il,today,limit);return <li key={q.id}><strong>{q.titolo}</strong>{q.ente?' · '+q.ente:''}{q.numero_brevetto?' · n. '+q.numero_brevetto:''}<br/><StatusBadge tone={state.tone}>{state.label}</StatusBadge>{q.conseguito_il&&<span className="tiny muted"> Conseguita il {formatValue(q.conseguito_il)}</span>}</li>;})}</ul>:<span className="muted">Nessuna qualifica registrata</span>}</td><td data-label="Corsi e autorizzazioni didattiche">{row.assignments.length?<ul>{row.assignments.map(a=>{const edition=editions.get(a.edizione_id);return <li key={a.id}><strong>{a.ruolo==='responsabile'?'Istruttore responsabile':'Aiuto-istruttore'}</strong><br/>{edition?<><Link href={'/gestionale/corsi/'+edition.id+'?tab=istruttori'}>{edition.nome}</Link> <StatusBadge tone={edition.stato==='annullato'?'danger':statusTone(edition.stato)}>{edition.stato}</StatusBadge><br/><Link href={'/gestionale/corsi/'+edition.id+'?tab=stampe'}>Documenti del corso</Link></>:'Edizione non disponibile'}</li>;})}</ul>:<span className="muted">Nessun corso assegnato</span>}</td><td data-label="Azioni"><div className="sc-row-actions"><ButtonLink href={'/gestionale/soci/'+row.personaId+'?tab=istruttore'} variant="secondary">Apri scheda</ButtonLink><ButtonLink href={'/gestionale/moduli/qualifiche?nuovo=1&persona='+row.personaId} variant="secondary">Aggiungi qualifica</ButtonLink></div></td></tr>)}</tbody></DataTable>:<EmptyState title="Nessun istruttore con questi filtri" description="Azzera la ricerca oppure registra una qualifica o un’assegnazione esistente."/>}
 {!failed&&<Pagination page={page} size={size} count={filtered.length} href={pageHref} label="istruttori"/>}
 </>;
}
