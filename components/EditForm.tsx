'use client';
import {useEffect,useId,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {markFormSaved} from '@/lib/dirty-navigation';
export type EditFailure={error:string;field?:string;href?:string};
type EditSuccess={next:string;error?:never};
function redirectDestination(error:unknown):string|null{
 if(!error||typeof error!=='object'||!('digest' in error)||typeof error.digest!=='string')return null;
 const parts=error.digest.split(';');
 if(parts[0]!=='NEXT_REDIRECT'||!['push','replace'].includes(parts[1])||!['303','307','308'].includes(parts.at(-2)??''))return null;
 const destination=parts.slice(2,-2).join(';');
 return destination.startsWith('/')&&!destination.startsWith('//')?destination:null;
}
export default function EditForm({action,children,className='stack',identifyRequest=false,successHref,showValidationErrors=false,resetOnSuccess=false}:{resetOnSuccess?:boolean;showValidationErrors?:boolean;successHref?:string;identifyRequest?:boolean;action:(data:FormData)=>Promise<void|EditFailure|EditSuccess>;children:ReactNode;className?:string}){
 const router=useRouter();
 const busy=useRef(false);
 const requestId=useRef<string | null>(null);
 const formRef=useRef<HTMLFormElement>(null),errorId=useId();
 const [pending,setPending]=useState(false);
 const [invalid,setInvalid]=useState(false);
 const [failure,setFailure]=useState<EditFailure>();
 const [anchor,setAnchor]=useState<HTMLElement|null>(null);
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(busy.current)return;
  const form=event.currentTarget;const data=new FormData(form);
  if(identifyRequest){
   requestId.current??=crypto.randomUUID();
   data.set('richiesta_id',requestId.current);
  }
  busy.current=true;setPending(true);setFailure(undefined);setInvalid(false);
  let navigating=false;
  try{
   const response=await action(data);
   if(response&&'error' in response&&response.error){
    const field=response.field?form.elements.namedItem(response.field):null;
    setAnchor(field instanceof HTMLElement?field.closest<HTMLElement>('.sc-field')??field.closest('label'):null);
    setFailure(response);
   }else{
    if(resetOnSuccess){form.reset();requestId.current=null;}
    markFormSaved(form);
    const destination=response&&'next' in response?response.next:successHref;
    if(destination){navigating=true;router.replace(destination);}
    if(successHref&&resetOnSuccess)router.refresh();
   }
  }catch(error){
   const destination=redirectDestination(error);
   if(destination){markFormSaved(form);navigating=true;router.replace(destination);}
   else{setAnchor(null);setFailure({error:'Salvataggio non riuscito. Puoi riprovare conservando i dati inseriti.'});}
  }
  finally{if(!navigating){busy.current=false;setPending(false);}}
 }
 useEffect(()=>{
  const field=failure?.field?formRef.current?.elements.namedItem(failure.field):null;
  if(!failure||pending)return;
  if(!(field instanceof HTMLElement)){document.getElementById(errorId)?.focus();return;}
  const previous=field.getAttribute('aria-describedby');field.setAttribute('aria-invalid','true');field.setAttribute('aria-describedby',[previous,errorId].filter(Boolean).join(' '));
  if(!pending){for(let el=field.parentElement;el;el=el.parentElement){if(el instanceof HTMLDetailsElement)el.open=true;}field.focus();}
  return()=>{field.removeAttribute('aria-invalid');if(previous)field.setAttribute('aria-describedby',previous);else field.removeAttribute('aria-describedby');};
 },[failure,pending,errorId]);
 const error=failure&&<span id={errorId} tabIndex={-1} role="alert" className="notice error">{failure.error} {failure.href&&<Link href={failure.href}>Apri quello esistente</Link>}</span>;
 return <form ref={formRef} data-dirty-form className={className+' edit-fields-form'} onSubmit={submit} onInvalid={()=>{if(showValidationErrors)setInvalid(true);}} onChange={()=>{if(invalid)setInvalid(false);}} onReset={()=>{setFailure(undefined);setAnchor(null);setInvalid(false);}} aria-busy={pending}>
 <fieldset className="edit-fields" disabled={pending}>{children}</fieldset>{anchor&&error?createPortal(error,anchor):error}
 {invalid&&<p role="alert" className="notice error">Compila correttamente tutti i campi obbligatori prima di registrare.</p>}
 {pending&&<p role="status">Salvataggio in corso…</p>}</form>;
}
