'use client';
import {useEffect,useRef,useState} from 'react';
import {cercaProvinceAction} from '@/app/comuni-actions';
import type {TipoComune} from '@/lib/province-comuni';
type Option={name:string;province:string};
export default function ComuneProvincia({tipo,comune='',provincia='',required=false}:{tipo:TipoComune;comune?:string;provincia?:string;required?:boolean}){
 const nascita=tipo==='nascita',townName=nascita?'luogo_nascita':'comune',provinceName=nascita?'provincia_nascita':'provincia_residenza',countryName=nascita?'stato_nascita':'stato_residenza';
 const town=useRef<HTMLInputElement>(null),province=useRef<HTMLInputElement>(null);
 const [choices,setChoices]=useState<Option[]>([]),[message,setMessage]=useState(''),[italy,setItaly]=useState(true);
 const [open,setOpen]=useState(false);
 function select(option:Option){
  const input=town.current,field=province.current;if(!input||!field)return;
  input.value=option.name;input.dispatchEvent(new Event('input',{bubbles:true}));
  field.value=option.province;field.dispatchEvent(new Event('input',{bubbles:true}));
  setOpen(false);field.focus();
 }
 useEffect(()=>{
  const input=town.current!,field=province.current!,form=input.form;if(!form)return;
  const read=(name:string)=>(form.elements.namedItem(name) as HTMLInputElement|null)?.value.trim().toUpperCase()??'';
  let seq=0,timer:ReturnType<typeof setTimeout>,lastKey='';
  function update(event?:Event){
   const el=event?.target;
   if(event&&(!(el instanceof HTMLInputElement)||![townName,countryName,...(nascita?['data_nascita']:[])].includes(el.name)))return;
   const name=read(townName),country=read(countryName),date=nascita?read('data_nascita'):'',local=['','IT','ITALIA'].includes(country);
   const key=JSON.stringify([name,country,date]);if(key===lastKey)return;
   const first=!lastKey;lastKey=key;setItaly(local);
   if(!nascita){
    const cap=form!.elements.namedItem('cap') as HTMLInputElement|null;
    if(cap&&required){cap.required=local;cap.minLength=local?4:0;}
   }
   const ticket=++seq;clearTimeout(timer);setChoices([]);setMessage('');
   if(!first){field.value='';field.dispatchEvent(new Event('input',{bubbles:true}));}
   if(!local||name.length<2||first)return;
   timer=setTimeout(async()=>{
    try{
     const {options,province:codes}=await cercaProvinceAction(name,country,tipo,date);
     if(ticket!==seq||read(townName)!==name||field.matches(':disabled'))return;
     setChoices(options);
     if(codes.length===1&&!field.value){
      field.value=codes[0];field.dispatchEvent(new Event('input',{bubbles:true}));
      setMessage('Provincia compilata automaticamente.');
     }else if(codes.length>1)setMessage('Più corrispondenze. Scegli il comune con la sigla corretta.');
     else if(!codes.length&&!options.length)setMessage('Comune non trovato. Controlla il nome e lo Stato.');
     else if(codes.length&&field.value&&!codes.includes(field.value))setMessage('Verifica la sigla provinciale.');
    }catch{if(ticket===seq)setMessage('Archivio temporaneamente non disponibile. Riprova.');}
   },250);
  }
  const reset=()=>{++seq;clearTimeout(timer);lastKey='';setChoices([]);setMessage('');queueMicrotask(()=>update());};
  form.addEventListener('input',update);form.addEventListener('change',update);form.addEventListener('reset',reset);update();
  return()=>{++seq;clearTimeout(timer);form.removeEventListener('input',update);form.removeEventListener('change',update);form.removeEventListener('reset',reset);};
 },[nascita,tipo,townName,countryName,required]);
 return <>
  <div className="sc-town" onFocus={()=>setOpen(true)} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false);}} onKeyDown={e=>{if(e.key==='Escape')setOpen(false);}}>
   <label>{nascita?'Comune di nascita (o città estera)':'Comune di residenza'}{required?' *':''}<input ref={town} name={townName} required={required} minLength={required?2:undefined} maxLength={nascita?150:100} defaultValue={comune} onInput={()=>setOpen(true)}/></label>
   {open&&choices.length>0&&<div className="sc-town-options" role="group" aria-label="Comuni suggeriti">{choices.map(p=><button type="button" key={p.name+p.province} onMouseDown={e=>e.preventDefault()} onClick={()=>select(p)}>{p.name} ({p.province})</button>)}</div>}
  </div>
  <div className="sc-province"><label>{nascita?'Provincia di nascita (SIGLA)':'Provincia di residenza (SIGLA)'}{italy&&required?' *':''}
   <input ref={province} name={provinceName} maxLength={2} placeholder={italy?'Es. FI':'EE o vuoto'} pattern={italy?'[A-Za-z]{2}':'[Ee]{2}'} autoCapitalize="characters" defaultValue={provincia}/></label>
   {message&&<span className="tiny muted" role="status">{message}</span>}</div>
 </>;
}
