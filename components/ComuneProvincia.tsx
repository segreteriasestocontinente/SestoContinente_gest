'use client';
import {useEffect,useRef,useState} from 'react';
import {cercaProvinceAction} from '@/app/comuni-actions';
import type {TipoComune} from '@/lib/province-comuni';

export default function ComuneProvincia({tipo,comune='',provincia='',required=false}:{tipo:TipoComune;comune?:string;provincia?:string;required?:boolean}){
 const nascita=tipo==='nascita',townName=nascita?'luogo_nascita':'comune',provinceName=nascita?'provincia_nascita':'provincia_residenza',countryName=nascita?'stato_nascita':'stato_residenza';
 const town=useRef<HTMLInputElement>(null),province=useRef<HTMLInputElement>(null);
 const [choices,setChoices]=useState<string[]>([]),[message,setMessage]=useState('');
 function assegna(value:string){
  const field=province.current;if(!field||field.value===value)return;
  field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}));
 }
 useEffect(()=>{
  const input=town.current,field=province.current,form=input?.form;if(!input||!field||!form)return;
  let seq=0,timer:ReturnType<typeof setTimeout>,lastKey='',previousTown=input.value,previousCountry=String(new FormData(form).get(countryName)??'').trim(),previousDate=String(new FormData(form).get('data_nascita')??'');
  function update(event?:Event){
   const target=event?.target;
   if(event&&(!(target instanceof HTMLInputElement)||![townName,countryName,'data_nascita'].includes(target.name)))return;
   const data=new FormData(form!),country=String(data.get(countryName)??'').trim(),date=nascita?String(data.get('data_nascita')??''):'',name=input!.value.trim();
   const key=JSON.stringify([name,country,date]);if(key===lastKey)return;
   if(event&&(input!.value!==previousTown||country!==previousCountry||(nascita&&date!==previousDate))){field!.value='';field!.dispatchEvent(new Event('input',{bubbles:true}));}
   previousTown=input!.value;previousCountry=country;previousDate=date;lastKey=key;
   const ticket=++seq;clearTimeout(timer);setChoices([]);setMessage('');
   if(!event||name.length<2||country&&!/^(italia|it)$/i.test(country))return;
   timer=setTimeout(async()=>{
    try{
     const options=await cercaProvinceAction(name,country,tipo,date);
     if(ticket!==seq)return;
     setChoices(options);
     if(options.length===1&&!field!.value){field!.value=options[0];field!.dispatchEvent(new Event('input',{bubbles:true}));field!.dispatchEvent(new Event('change',{bubbles:true}));setMessage('Provincia compilata automaticamente.');}
     else if(options.length>1)setMessage('Comune omonimo o storico: scegli la provincia corretta.');
     else if(options.length===0)setMessage('Comune non individuato: verifica il nome oppure inserisci la sigla manualmente.');
     else if(field!.value.toUpperCase()!==options[0])setMessage('Controlla la provincia: l’archivio suggerisce '+options[0]+'.');
    }catch{if(ticket===seq)setMessage('Archivio temporaneamente non disponibile: puoi inserire la sigla manualmente.');}
   },350);
  }
  const reset=()=>{++seq;clearTimeout(timer);lastKey='';previousTown=input.value;previousCountry=String(new FormData(form).get(countryName)??'').trim();previousDate=String(new FormData(form).get('data_nascita')??'');setChoices([]);setMessage('');};
  form.addEventListener('input',update);form.addEventListener('change',update);form.addEventListener('reset',reset);update();
  return()=>{++seq;clearTimeout(timer);form.removeEventListener('input',update);form.removeEventListener('change',update);form.removeEventListener('reset',reset);};
 },[nascita,tipo,townName,countryName]);
 return <>
  <label>{nascita?'Comune di nascita (o città estera)':'Comune di residenza'}{required?' *':''}<input ref={town} name={townName} required={required} minLength={required?2:undefined} maxLength={nascita?150:100} defaultValue={comune}/></label>
  <div className="stack"><label>{nascita?'Provincia di nascita':'Provincia di residenza'}<input ref={province} name={provinceName} maxLength={2} pattern="[A-Za-z]{2}" autoCapitalize="characters" defaultValue={provincia} onInput={e=>{e.currentTarget.value=e.currentTarget.value.toUpperCase();}}/></label>
  {choices.length>1&&<label>Seleziona provincia<select value="" onChange={e=>assegna(e.target.value)}><option value="">Scegli sigla</option>{choices.map(p=><option key={p} value={p}>{p}</option>)}</select></label>}
  {message&&<span className="tiny muted" role="status">{message}</span>}</div>
 </>;
}
