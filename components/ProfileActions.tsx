'use client';
import {useEffect,useRef,useState} from 'react';
import {saveProfileGroup} from '@/lib/profile-save';
export default function ProfileActions(){
 const ref=useRef<HTMLDivElement>(null);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{
  const group=ref.current?.closest('[data-profile]');if(!group)return;
  const clear=()=>setMessage('');
  const pending=(e:Event)=>setBusy((e as CustomEvent<boolean>).detail);
  group.addEventListener('input',clear);group.addEventListener('sc:saving',pending);
  return()=>{group.removeEventListener('input',clear);group.removeEventListener('sc:saving',pending);};
 },[]);
 return <div ref={ref} className="sc-profile-actions">
  <span role="status">{message}</span>
  <button type="button" className="button" disabled={busy} onClick={async()=>{
   const group=ref.current!.closest<HTMLElement>('[data-profile]')!;
   const result=await saveProfileGroup(group);
   setMessage(result==='saved'?'Modifiche salvate correttamente.':result==='clean'?'Nessuna modifica da salvare.':'Controlla i campi evidenziati.');
  }}>{busy?'Salvataggio in corso…':'Salva modifiche'}</button>
 </div>;
}
