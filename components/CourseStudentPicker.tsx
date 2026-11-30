'use client';
import {useEffect,useRef,useState} from 'react';
import {localSearchTerms,matchesLocalSearch} from '@/lib/search-match';
import {canListCourseStudent,enrollmentEligibility,canReserveCourseStudent} from '@/lib/course-ui';
type Candidate={id:string;name:string;membership:string|null;hasValidCard:boolean;eligible:boolean;alreadyEnrolled:boolean;isDirector:boolean;isInstructor?:boolean;assignedToEdition?:boolean;unavailable:boolean;emergencyLoaded:boolean;emergencyName?:string;emergencyPhone?:string};
export default function CourseStudentPicker({people}:{people:Candidate[]}){
 const root=useRef<HTMLDivElement>(null),[search,setSearch]=useState(''),[id,setId]=useState('');
 const [deroga,setDeroga]=useState(false),[motivo,setMotivo]=useState(''),[riserva,setRiserva]=useState(false);
 useEffect(()=>{const form=root.current?.closest('form');const reset=()=>{setSearch('');setId('');setDeroga(false);setMotivo('');setRiserva(false);};form?.addEventListener('reset',reset);return()=>form?.removeEventListener('reset',reset);},[]);
 const terms=localSearchTerms(search);
 const visible=people.filter(p=>canListCourseStudent(p,deroga)&&(p.id===id||matchesLocalSearch(p.name,terms)));
 const selected=visible.find(p=>p.id===id),reason=selected?enrollmentEligibility(selected):'',reserveAvailable=Boolean(selected&&canReserveCourseStudent(selected,deroga,true)),reserve=reserveAvailable&&riserva;
 return <div ref={root} className="stack">
 <label className="check-label"><input type="checkbox" name="deroga_istruttore" checked={deroga} onChange={e=>{setDeroga(e.target.checked);setId('');setMotivo('');setRiserva(false);}}/>Consenti iscrizione di un istruttore in deroga</label>
 <label>Cerca persona<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Nome o cognome" data-dirty-ignore/></label>
 <label>Allievo<select name="persona_id" required value={id} onChange={e=>{setId(e.target.value);setMotivo('');setRiserva(false);}}><option value="">Seleziona persona…</option>{visible.map(p=><option key={p.id} value={p.id}>{p.name}{p.isInstructor?' · Istruttore (deroga)':''}{enrollmentEligibility(p)?canReserveCourseStudent(p,deroga,true)?' · Riserva disponibile':' · Non iscrivibile':' · Iscrivibile'}</option>)}</select></label>
 {selected&&<div className="sc-card"><p>Adesione: <strong>{selected.membership?.replaceAll('_',' ')??'Non acquisita'}</strong></p><p>Tesseramento: <strong>{selected.unavailable?'Da verificare':selected.hasValidCard?'Attivo e valido':'Non valido o mancante'}</strong></p><p role="status" className={'notice '+(reason?'warning':'success')}>{reason||'Requisiti associativi attuali soddisfatti'}</p><p>Contatto di emergenza registrato: {selected.emergencyLoaded?(selected.emergencyName?[selected.emergencyName,selected.emergencyPhone].filter(Boolean).join(' · '):'Non acquisito'):'Consulta la scheda socio'}</p></div>}
 {selected?.isInstructor&&<label>Motivazione della deroga (obbligatoria)<textarea name="deroga_motivo" value={motivo} onChange={e=>setMotivo(e.target.value)} required minLength={5} maxLength={500} placeholder="Es. aggiornamento didattico in un’altra edizione della stessa disciplina"/></label>}
 {reserveAvailable&&<div className="notice warning"><p>Se manca il tesseramento o un altro requisito, puoi inserire l’allievo con riserva. La frequenza e il brevetto restano bloccati fino alla verifica.</p><label className="check-label"><input type="checkbox" name="riserva_tesseramento" checked={riserva} onChange={e=>setRiserva(e.target.checked)}/>Autorizzo l’iscrizione con riserva</label></div>}
 {selected&&!reserve&&!reason&&<fieldset key={selected.id} className="stack"><legend>Verifica per l’iscrizione ordinaria</legend><label className="check-label"><input type="checkbox" name="requisiti_specifici_verificati" required/>Requisiti didattici specifici ed eventuali equipollenze verificati</label><label className="check-label"><input type="checkbox" name="tutore_verificato"/>Autorizzazione del tutore verificata (se minore)</label></fieldset>}
 <input type="hidden" name="stato" value={reserve?'in_attesa':'iscritto'}/><button type="submit" className="button" disabled={!selected||Boolean(reason&&!reserve)||Boolean(selected?.isInstructor&&motivo.trim().length<5)}>{reserve?'Conferma iscrizione con riserva':'Conferma iscrizione'}</button>
 </div>;
}
