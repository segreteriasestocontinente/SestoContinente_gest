'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {previewCourseRequirements} from '../actions';
import {reservationState,reservationBlockAction} from '@/lib/course-reservation-ui';
type Option={id:string;name:string};
export default function CourseRequestFields({edition,options}:{edition:string;options:Option[]}){
 const [person,setPerson]=useState(options.length===1?options[0].id:'');
 const [revision,setRevision]=useState(0);
 const [result,setResult]=useState<{person:string;edition:string;revision:number;blocks:string[]|null}|null>(null);
 const selected=options.some(o=>o.id===person)?person:'';
 useEffect(()=>{
  if(!selected)return;
  let active=true;
  const finish=(blocks:string[]|null)=>{if(active)setResult({person:selected,edition,revision,blocks});};
  previewCourseRequirements(selected,edition).then(finish,()=>finish(null));
  return()=>{active=false;};
 },[selected,edition,revision]);
 const current=result?.person===selected&&result.edition===edition&&result.revision===revision?result:null;
 const details=current?.blocks?reservationState({stato:'da_verificare',blocchi:current.blocks}).blockDetails:[];
 return <>
 {options.length===1?<><input type="hidden" name="persona_id" value={options[0].id}/><p>Iscrizione per <strong>{options[0].name}</strong></p></>:<label>Per chi richiedi l’iscrizione?<select name="persona_id" required value={selected} onChange={e=>{setResult(null);setPerson(e.target.value);}}><option value="">Seleziona</option>{options.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
 {selected&&<section aria-label="Anteprima dei requisiti">
 <h3>Requisiti da verificare</h3>
 {!current?<p role="status">Verifica in corso…</p>:current.blocks===null?<><p role="alert">Anteprima non disponibile. La segreteria dovrà verificare i requisiti.</p><button type="button" className="button ghost" onClick={()=>{setResult(null);setRevision(n=>n+1);}}>Riprova verifica</button></>:details.length?<ul>{details.map((r,j)=>{const a=reservationBlockAction(r.code,selected);return <li key={j}>{r.label} · {a.href?<Link href={a.href} prefetch={false}>{a.label}</Link>:a.label}</li>;})}</ul>:<p>Nessun blocco rilevato nell’anteprima. La verifica della segreteria resta necessaria.</p>}
 </section>}
 <p className="hint">La segreteria verifica i requisiti. L’invio non autorizza la frequenza.</p><button className="button" disabled={!selected||!current}>Conferma richiesta</button>
 </>;
}
