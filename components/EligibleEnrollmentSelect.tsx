"use client";
import {useEffect,useRef,useState} from 'react';
import {canListCourseStudent} from '@/lib/course-ui';
type Edition={id:string;nome:string;stagione_id:string;stato:string;direttore_id?:string|null;assignedIds?:string[];enrolledIds?:string[]};
type Eligible={persona_id:string;nome:string;cognome:string;isInstructor?:boolean};
export default function EligibleEnrollmentSelect({editions,eligible,initialPerson=''}:{editions:Edition[];eligible:Eligible[];initialPerson?:string}){
 const [edition,setEdition]=useState('');const [person,setPerson]=useState('');const [deroga,setDeroga]=useState(false);const [motivo,setMotivo]=useState('');
 const select=useRef<HTMLSelectElement>(null);
 useEffect(()=>{const form=select.current?.closest('form');const reset=()=>{setEdition('');setPerson('');setDeroga(false);setMotivo('');};form?.addEventListener('reset',reset);return()=>form?.removeEventListener('reset',reset);},[]);
 const chosen=editions.find(e=>e.id===edition);
 const candidate=(p:Eligible,e:Edition|undefined)=>Boolean(e)&&canListCourseStudent({isDirector:p.persona_id===e?.direttore_id,assignedToEdition:e?.assignedIds?.includes(p.persona_id),alreadyEnrolled:e?.enrolledIds?.includes(p.persona_id),isInstructor:p.isInstructor},deroga);
 const people=eligible.filter(p=>candidate(p,chosen)).sort((a,b)=>a.cognome.localeCompare(b.cognome,'it')||a.nome.localeCompare(b.nome,'it'));
 const selected=people.find(p=>p.persona_id===person);
 return <><label>Corso stagionale<select ref={select} name="edizione_id" required value={edition} onChange={e=>{setEdition(e.target.value);setMotivo('');const next=editions.find(ed=>ed.id===e.target.value);setPerson(eligible.some(p=>p.persona_id===initialPerson&&candidate(p,next))?initialPerson:'');}}><option value="">Seleziona...</option>{editions.filter(e=>['programmato','attivo'].includes(e.stato)).sort((a,b)=>a.nome.localeCompare(b.nome,'it')).map(e=><option key={e.id} value={e.id}>{e.nome}</option>)}</select></label><label className="check-label"><input type="checkbox" name="deroga_istruttore" checked={deroga} onChange={e=>{setDeroga(e.target.checked);setPerson('');setMotivo('');}}/>Consenti iscrizione di un istruttore in deroga</label><label>Allievo in anagrafica<select name="persona_id" required value={person} onChange={e=>{setPerson(e.target.value);setMotivo('');}}><option value="">{people.length?'Seleziona...':'Nessun allievo disponibile'}</option>{people.map(p=><option key={p.persona_id} value={p.persona_id}>{p.cognome} {p.nome}{p.isInstructor?' · Istruttore (deroga)':''}</option>)}</select></label>{selected?.isInstructor&&<label>Motivazione della deroga (obbligatoria)<textarea name="deroga_motivo" value={motivo} onChange={e=>setMotivo(e.target.value)} required minLength={5} maxLength={500}/></label>}<label>Stato<input readOnly value="In attesa di verifica didattica"/><input type="hidden" name="stato" value="in_attesa"/></label></>;
}
