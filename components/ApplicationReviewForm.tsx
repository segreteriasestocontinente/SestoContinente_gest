'use client';

import {useRef,useState,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {markFormSaved} from '@/lib/dirty-navigation';
import {decideApplicationAction} from '@/app/actions';
import {decisionValidation,type ReviewCheck} from '@/lib/application-review';

export type ExistingPersonMatch={id:string;nome:string;cognome:string;data_nascita:string|null;codice_fiscale:string|null;luogo_nascita:string|null;
 indirizzo:string|null;civico:string|null;cap:string|null;comune:string|null;provincia_residenza:string|null;stato_residenza:string|null;residenzaDomanda:string};

export default function ApplicationReviewForm({id,expectedState,expectedModified,testMode,checks,existingPerson}:{id:string;expectedState:string;expectedModified:string;testMode:boolean;checks:ReviewCheck[];existingPerson?:ExistingPersonMatch}){
 const router=useRouter();
 const residenza=existingPerson&&[existingPerson.indirizzo,existingPerson.civico,existingPerson.cap,existingPerson.comune,existingPerson.provincia_residenza,existingPerson.stato_residenza].filter(Boolean).join(' · ');
 const [confirmed,setConfirmed]=useState(false);
 const [message,setMessage]=useState('');
 const [note,setNote]=useState('');
 const [error,setError]=useState('');
 const [pending,setPending]=useState(false);
 const submitting=useRef(false);
 const request=useRef<string|null>(null);
 const blockingChecks=checks.filter(c=>c.status!=='ok');
 const blocked=blockingChecks.length>0;
 const approveLabel=existingPerson?'Collega anagrafica e conferma verifica':testMode?'Approva (collaudo)':'Conferma verifica';
 const noteField=<label>Motivazione interna (solo in caso di rifiuto)<textarea name="motivo_interno" rows={3} value={note} onChange={e=>setNote(e.target.value)} disabled={pending} placeholder="Visibile soltanto alla segreteria"/></label>;
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(submitting.current)return;
  const button=(e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null;
  const action=button?.value??'';
  const validation=decisionValidation(action,confirmed,message,note);
  if(validation){setError(validation);return;}
  if(action==='approvata'&&blocked){setError('Risolvi i controlli bloccanti prima di approvare.');return;}
  const form=e.currentTarget;const data=new FormData(form);data.set('action',action);
  request.current??=crypto.randomUUID();data.set('richiesta_operazione',request.current);data.set('stato_atteso',expectedState);data.set('modificato_atteso',expectedModified);
  if(existingPerson&&confirmed)data.set('verifiche_confermate','on');
  submitting.current=true;setPending(true);setError('');
  let succeeded=false;
  try{
   const result=await decideApplicationAction(data);
   if(result.error){request.current=null;setError(result.error);return;}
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
     <div><dt>Residenza in archivio</dt><dd style={{margin:0}}>{residenza||'Non registrata'}</dd></div>
     <div><dt>Residenza nella domanda</dt><dd style={{margin:0}}>{existingPerson.residenzaDomanda||'Non indicata'}</dd></div>
    </dl>
    {residenza&&residenza!==existingPerson.residenzaDomanda&&<p>Controlla i due indirizzi. Se i dati sono in conflitto, il collegamento conserva la residenza in archivio. Per aggiornarla, verifica la variazione nella scheda socio.</p>}
    <input type="hidden" name="persona_esistente" value={existingPerson.id}/>
    <label className="check-label"><input type="checkbox" name="collegamento_confermato" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={pending}/><span>{testMode?'Confermo di aver simulato le verifiche di identità, titolarità, duplicati e competenza a deliberare e autorizzo il collegamento.':'Confermo di aver effettuato le verifiche preliminari, incluse identità, titolarità dell’account, duplicati, poteri del tutore (se previsto) e competenza a deliberare, e autorizzo il collegamento a questa persona.'}</span></label>
   </section>}
   <label>Messaggio per eventuale integrazione<textarea name="messaggio" rows={3} value={message} onChange={e=>setMessage(e.target.value)} disabled={pending} placeholder="Indica le informazioni da correggere (minimo 10 caratteri)"/></label>
   {noteField}
   {!existingPerson&&<label className="check-label"><input name="verifiche_confermate" type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={pending}/><span>{testMode?'Confermo di aver simulato le verifiche preliminari sui dati di collaudo (identità, duplicati e competenza a deliberare).':'Confermo di aver effettuato le verifiche previste prima dell’approvazione, incluse identità, duplicati e competenza a deliberare.'}</span></label>}
   <div id="review-feedback" aria-live="polite">
    {!confirmed&&<p className="notice warning">Per abilitare «{approveLabel}», conferma le verifiche preliminari.</p>}
    {blockingChecks.length>0&&<div className="notice error"><strong>Controlli da risolvere prima di approvare:</strong><ul>{blockingChecks.map(c=><li key={c.label}>{c.label}: {c.detail}</li>)}</ul><p>Puoi comunque chiedere un’integrazione o respingere.</p></div>}
    {error&&<p role="alert" className="notice error">{error}</p>}
    {pending&&<p role="status">Registrazione della decisione in corso…</p>}
   </div>
   <div className="form-actions wrap" style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 12rem),1fr))',alignItems:'stretch'}}><button className="button" name="action" value="approvata" type="submit" disabled={pending||!confirmed||blocked} aria-describedby="review-feedback" style={{opacity:pending||!confirmed||blocked?0.55:1,width:'100%',minWidth:0,wordBreak:'normal',overflowWrap:'normal'}}>{approveLabel}</button><button className="button ghost" name="action" value="integrazione" type="submit" style={{width:'100%',minWidth:0,wordBreak:'normal',overflowWrap:'normal'}} disabled={pending}>Chiedi integrazione</button><button className="button danger" name="action" value="respinta" type="submit" style={{width:'100%',minWidth:0,wordBreak:'normal',overflowWrap:'normal'}} disabled={pending}>Respingi</button></div>
  </form>
 </div>;
}
