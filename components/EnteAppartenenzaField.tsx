'use client';
import {useState} from 'react';
import {createEnteAppartenenzaAction,searchEntiAppartenenzaAction} from '@/app/actions';

export type EnteAppartenenza = {id:string;nome:string;comune:string};
const label=(ente:EnteAppartenenza)=>ente.comune?`${ente.nome} · ${ente.comune}`:ente.nome;

export default function EnteAppartenenzaField({initial,disabled=false}:{initial?:EnteAppartenenza|null;disabled?:boolean}){
 const [selected,setSelected]=useState<EnteAppartenenza|null>(initial??null);
 const [query,setQuery]=useState('');const [items,setItems]=useState<EnteAppartenenza[]>([]);
 const [searched,setSearched]=useState(false);const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');const [notice,setNotice]=useState('');
 const [newName,setNewName]=useState('');const [newComune,setNewComune]=useState('');
 async function search(){
  if(busy)return;setBusy(true);setError('');setNotice('');
  const data=new FormData();data.set('ricerca',query);
  try{const result=await searchEntiAppartenenzaAction(data);if(result.error){setError(result.error);setItems([]);}else{setItems(result.items??[]);setSearched(true);setNewName(query.trim());}}
  catch{setError('Ricerca non riuscita. Riprova.');}
  finally{setBusy(false);}
 }
 async function create(){
  if(busy)return;setBusy(true);setError('');setNotice('');
  const data=new FormData();data.set('nome',newName);data.set('comune',newComune);
  try{const result=await createEnteAppartenenzaAction(data);if(result.error||!result.item){setError(result.error??'Ente non creato. Riprova.');}else{setSelected(result.item);setItems(current=>[result.item!,...current.filter(item=>item.id!==result.item!.id)]);setSearched(true);setNotice(result.created?'Ente creato e selezionato.':'Ente già presente: è stato selezionato senza creare duplicati.');setNewName('');setNewComune('');}}
  catch{setError('Creazione non riuscita. Riprova.');}
  finally{setBusy(false);}
 }
 if(disabled)return <div className="sc-form-section"><p className="muted">Facoltativo. Dopo la verifica email potrai cercare un ente già registrato oppure aggiungerne uno.</p><input type="hidden" name="ente_appartenenza_id" value=""/><input type="hidden" name="ente_appartenenza_label" value=""/></div>;
 return <div className="sc-form-section stack">
  <input type="hidden" name="ente_appartenenza_id" value={selected?.id??''}/><input type="hidden" name="ente_appartenenza_label" value={selected?label(selected):''}/>
  <p className="muted">Facoltativo. Indica l’ente associativo o sportivo di appartenenza, distinto dall’ente che rilascia eventuali tesseramenti.</p>
  {selected?<div className="notice success" role="status"><strong>Ente selezionato:</strong> {label(selected)} <button type="button" className="button ghost" disabled={busy} onClick={()=>{setSelected(null);setNotice('');}}>Rimuovi selezione</button></div>:<p>Nessun ente selezionato.</p>}
  <div className="form-grid">
   <label className="span-2">Cerca per nome<input name="ente_appartenenza_ricerca" value={query} maxLength={100} disabled={busy} autoComplete="off" placeholder="Nome dell’ente" onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void search();}}}/></label>
  </div>
  <div className="actions"><button type="button" className="button secondary" disabled={busy} onClick={()=>void search()}>{busy?'Operazione in corso…':'Cerca enti'}</button></div>
  {searched&&!error&&(items.length?<ul className="sc-choice-list" aria-label="Risultati ricerca enti">{items.map(item=><li key={item.id}><button type="button" className={selected?.id===item.id?'button':'button secondary'} disabled={busy} onClick={()=>{setSelected(item);setNotice('Ente esistente selezionato.');setError('');}}>{label(item)}</button></li>)}</ul>:<p role="status">Nessun ente trovato. Puoi crearlo con i dati controllati.</p>)}
  <details className="sc-card"><summary>Aggiungi un ente non presente</summary><div className="form-grid">
   <label className="span-2">Nome dell’ente *<input value={newName} onChange={e=>setNewName(e.target.value)} minLength={2} maxLength={160} disabled={busy} autoComplete="organization"/></label>
   <label className="span-2">Comune o località (facoltativo)<input value={newComune} onChange={e=>setNewComune(e.target.value)} maxLength={120} disabled={busy} autoComplete="address-level2"/></label>
  </div><p className="hint">Spazi ripetuti e maiuscole/minuscole vengono normalizzati. Se nome e località corrispondono a un ente esistente, verrà riutilizzato.</p><button type="button" className="button secondary" disabled={busy||newName.trim().length<2} onClick={()=>void create()}>Crea e seleziona</button></details>
  <div aria-live="polite">{notice&&<p className="notice success" role="status">{notice}</p>}{error&&<p className="notice error" role="alert">{error}</p>}</div>
 </div>;
}
