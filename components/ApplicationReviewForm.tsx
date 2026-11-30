'use client';

import {useRef,useState,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {markFormSaved} from '@/lib/dirty-navigation';
import {decideApplicationAction} from '@/app/actions';
import {decisionValidation,type ReviewCheck} from '@/lib/application-review';

export type ExistingPersonMatch={id:string;nome:string;cognome:string;data_nascita:string|null;codice_fiscale:string|null;luogo_nascita:string|null};

export default function ApplicationReviewForm({id,testMode,checks,existingPerson}:{id:string;testMode:boolean;checks:ReviewCheck[];existingPerson?:ExistingPersonMatch}){
 const router=useRouter();
 const [confirmed,setConfirmed]=useState(false);
 const [linkConfirmed,setLinkConfirmed]=useState(false);
 const [message,setMessage]=useState('');
 const [note,setNote]=useState('');
 const [error,setError]=useState('');
 const [pending,setPending]=useState(false);
 const submitting=useRef(false);
 const blockingChecks=checks.filter(c=>c.status==='blocked'||(Boolean(existingPerson)&&c.status==='unknown'));
 const linkIncomplete=Boolean(existingPerson&&(!linkConfirmed||note.trim().length<10));
 const blocked=blockingChecks.length>0||linkIncomplete;
 const approveLabel=existingPerson?'Collega anagrafica e approva':testMode?'Approva (collaudo)':'Approva';
 const noteField=<label>{existingPerson?'Motivazione interna (obbligatoria per il collegamento o il rifiuto)':'Motivazione interna (obbligatoria per il rifiuto)'}<textarea name="motivo_interno" rows={3} value={note} onChange={e=>setNote(e.target.value)} disabled={pending} placeholder={existingPerson?'Es. Identità e titolarità verificate sul documento (minimo 10 caratteri)':'Visibile soltanto alla segreteria'}/></label>;
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(submitting.current)return;
  const button=(e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null;
  const action=button?.value??'';
  const validation=decisionValidation(action,confirmed,message,note);
  if(validation){setError(validation);return;}
  if(action==='approvata'&&blocked){setError('Risolvi i controlli bloccanti prima di approvare.');return;}
  const form=e.currentTarget;const data=new FormData(form);data.set('action',action);
  submitting.current=true;setPending(true);setError('');
  let succeeded=false;
  try{
   const result=await decideApplicationAction(data);
   if(result.error){setError(result.error);return;}
   if(result.next){markFormSaved(form);router.push(result.next);router.refresh();succeeded=true;}
  }catch{setError('Esito non verificabile. Le note sono ancora presenti: ricarica lo stato della pratica prima di ripetere l’operazione.');}
  finally{if(!succeeded){submitting.current=false;setPending(false);}}
 }
 return <div className="stack">
  <h3>Verifiche preliminari</h3>
  <div className="stack" aria-label="Controlli automatici della pratica">
   {checks.map(c=><div key={c.label} className={`notice ${c.status==='ok'?'success':c.status==='blocked'?'error':'warning'}`} style={{margin:0}}><strong>{c.label} — {c.status==='ok'?'OK':c.status==='blocked'?'Da risolvere':'Da verificare'}</strong><div>{c.detail}</div></div>)}
  </div>
  <p className="muted tiny">Controlli indicativi al caricamento della scheda. Il database ripete le verifiche previste quando registri la decisione. Se modifichi i dati in un’altra scheda, ricarica questa pagina.</p>
  <div className="notice warning"><strong>{testMode?'Verifiche simulate — COLLAUDO':'Verifiche manuali obbligatorie'}</strong><p>Controlla identità, poteri del tutore (se previsto), possibili duplicati, competenza statutaria e documentazione. {testMode?'Usa soltanto dati di prova: la conferma non attesta verifiche reali.':'La conferma non sostituisce le verifiche effettive della segreteria.'}</p></div>
  <h3>Decisione della segreteria</h3>
  <form data-dirty-form onSubmit={submit} className="stack">
   <input type="hidden" name="id" value={id}/>
   {existingPerson&&<section className="notice warning stack" aria-label="Collegamento al socio già presente" style={{margin:0}}>
    <strong>Socio già presente — collega l’account senza creare una seconda anagrafica</strong>
    <p>Confronta i dati del libro soci con la domanda e verifica il documento e la titolarità dell’account. Non occorre uscire da questa pagina. Lo storico del socio sarà conservato.</p>
    <dl style={{display:'grid',gridTemplateColumns:'minmax(0,1fr)',gap:'0.3rem',margin:0,overflowWrap:'anywhere'}}>
     <div><dt>Nome e cognome nel libro soci</dt><dd style={{margin:0,fontWeight:600}}>{existingPerson.nome} {existingPerson.cognome}</dd></div>
     <div><dt>Data di nascita</dt><dd style={{margin:0}}>{existingPerson.data_nascita?.split('-').reverse().join('/')||'Non disponibile'}</dd></div>
     <div><dt>Luogo di nascita</dt><dd style={{margin:0}}>{existingPerson.luogo_nascita||'Non disponibile'}</dd></div>
     <div><dt>Codice fiscale</dt><dd style={{margin:0}}>{existingPerson.codice_fiscale||'Non disponibile'}</dd></div>
    </dl>
    <input type="hidden" name="persona_esistente" value={existingPerson.id}/>
    <label className="check-label"><input type="checkbox" name="collegamento_confermato" checked={linkConfirmed} onChange={e=>setLinkConfirmed(e.target.checked)} disabled={pending}/><span>Ho verificato l’identità e la titolarità: confermo il collegamento a questa persona.</span></label>
    {noteField}
    <p className="tiny" aria-live="polite">{note.trim().length<10?'Motivazione: '+note.trim().length+'/10 caratteri minimi.':'Motivazione compilata.'} La nota è riservata alla segreteria.</p>
   </section>}
   <label>Messaggio per eventuale integrazione<textarea name="messaggio" rows={3} value={message} onChange={e=>setMessage(e.target.value)} disabled={pending} placeholder="Indica le informazioni da correggere (minimo 10 caratteri)"/></label>
   {!existingPerson&&noteField}
   <label className="check-label"><input name="verifiche_confermate" type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={pending}/><span>{testMode?'Confermo di aver simulato le verifiche preliminari sui dati di collaudo (identità, duplicati e competenza a deliberare).':'Confermo di aver effettuato le verifiche previste prima dell’approvazione, incluse identità, duplicati e competenza a deliberare.'}</span></label>
   <div id="review-feedback" aria-live="polite">
    {!confirmed&&<p className="notice warning">Per abilitare «{approveLabel}», conferma le verifiche preliminari.</p>}
    {linkIncomplete&&<p className="notice warning">{!linkConfirmed?'Conferma il collegamento al socio esistente. ':''}{note.trim().length<10?'Compila la motivazione interna (almeno 10 caratteri).':''}</p>}
    {blockingChecks.length>0&&<div className="notice error"><strong>Controlli da risolvere prima di approvare:</strong><ul>{blockingChecks.map(c=><li key={c.label}>{c.label}: {c.detail}</li>)}</ul><p>Puoi comunque chiedere un’integrazione o respingere.</p></div>}
    {error&&<p role="alert" className="notice error">{error}</p>}
    {pending&&<p role="status">Registrazione della decisione in corso…</p>}
   </div>
   <div className="form-actions wrap" style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 12rem),1fr))',alignItems:'stretch'}}><button className="button" name="action" value="approvata" type="submit" disabled={pending||!confirmed||blocked} aria-describedby="review-feedback" style={{opacity:pending||!confirmed||blocked?0.55:1,width:'100%',minWidth:0,wordBreak:'normal',overflowWrap:'normal'}}>{approveLabel}</button><button className="button ghost" name="action" value="integrazione" type="submit" style={{width:'100%',minWidth:0,wordBreak:'normal',overflowWrap:'normal'}} disabled={pending}>Chiedi integrazione</button><button className="button danger" name="action" value="respinta" type="submit" style={{width:'100%',minWidth:0,wordBreak:'normal',overflowWrap:'normal'}} disabled={pending}>Respingi</button></div>
  </form>
 </div>;
}
