'use client';
import {useEffect,useId,useRef,useState,type ReactNode,type MouseEvent,type PointerEvent} from 'react';
import {createPortal} from 'react-dom';
import {usePathname} from 'next/navigation';
import {requestDiscard} from '@/lib/dirty-navigation';
import {Icon} from './Icon';

type Props={title:string;trigger:string;children:ReactNode;initialOpen?:boolean;variant?:'drawer'|'modal';primary?:boolean;danger?:boolean;protectDoubleClick?:boolean};
/** Only the trigger is rendered in the table. The form mounts in the body portal on demand. */
export function Drawer({title,trigger,children,initialOpen=false,variant='drawer',primary=false,danger=false,protectDoubleClick=false}:Props){
 const [open,setOpen]=useState(initialOpen),[mounted,setMounted]=useState(false);
 const dialog=useRef<HTMLDialogElement>(null),button=useRef<HTMLButtonElement>(null),closeButton=useRef<HTMLButtonElement>(null);
 const titleId=useId(),path=usePathname();
 const openedRoute=useRef('');
 const openedAt=useRef(0),openingPoint=useRef<{x:number;y:number}|null>(null);
 const previousInitial=useRef(initialOpen),openingTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 useEffect(()=>()=>{if(openingTimer.current!==null)clearTimeout(openingTimer.current);},[]);
 function openFromClick(e:MouseEvent<HTMLButtonElement>){
  if(openingTimer.current!==null){clearTimeout(openingTimer.current);openingTimer.current=null;}
  openingPoint.current=e.detail>0?{x:e.clientX,y:e.clientY}:null;
  // Wait for the pointer double-click sequence before placing the modal over the trigger.
  // Keyboard activation stays immediate. Only the enrollment drawer opts into the delay.
  if(protectDoubleClick&&e.detail>0){openingTimer.current=setTimeout(()=>{openingTimer.current=null;setOpen(true);},320);return;}
  setOpen(true);
 }
 function suppressOpeningPointer(e:MouseEvent<HTMLDialogElement>|PointerEvent<HTMLDialogElement>){
  const point=openingPoint.current;
  if(protectDoubleClick&&point&&performance.now()-openedAt.current<500&&Math.hypot(e.clientX-point.x,e.clientY-point.y)<24&&(e.type==='pointerdown'||e.detail>0)){
   e.preventDefault();e.stopPropagation();
  }
 }
 useEffect(()=>setMounted(true),[]);
 useEffect(()=>{if(previousInitial.current!==initialOpen){previousInitial.current=initialOpen;setOpen(initialOpen);}},[initialOpen]);
 function finish(){
  if(dialog.current?.open)dialog.current.close();
  setOpen(false);
  requestAnimationFrame(()=>button.current?.focus());
 }
 function close(){
  const panel=dialog.current;if(!panel)return;
  if(panel.querySelector('[aria-busy="true"]'))return;
  requestDiscard({container:panel,trigger:closeButton.current,proceed:finish});
 }
 useEffect(()=>{
  const panel=dialog.current;
  if(!open||!mounted||!panel)return;
  openedRoute.current=window.location.pathname+window.location.search;
  if(!panel.open){openedAt.current=performance.now();panel.showModal();}
  closeButton.current?.focus();
  const onCloseRequest=(event:Event)=>{event.preventDefault();close();};
  const saved=(event:Event)=>{const form=(event as CustomEvent<HTMLFormElement>).detail;if(form instanceof HTMLFormElement&&panel.contains(form))finish();};
  document.addEventListener('sc:form-saved',saved);
  panel.addEventListener('sc:panel-close',onCloseRequest);
  return()=>{document.removeEventListener('sc:form-saved',saved);panel.removeEventListener('sc:panel-close',onCloseRequest);if(panel.open)panel.close();};
 },[open,mounted]);
 useEffect(()=>{
  if(!open||!mounted)return;
  const check=()=>{
   const current=window.location.pathname+window.location.search;
   if(current===openedRoute.current)return;
   const msg=new URLSearchParams(window.location.search).get('msg')??'';
   if(window.location.pathname!==openedRoute.current.split('?')[0]||['ok','salvato','eliminato','modificato','rimosso','iscritto','moduli_salvati','lezione_creata','salvata','annullata','pagato','rettificato','componente_ok','avviata','bozza_ok','modificata','approvato'].includes(msg))finish();
  };
  const observer=new MutationObserver(check);observer.observe(document.body,{childList:true,subtree:true});window.addEventListener('popstate',check);
  return()=>{observer.disconnect();window.removeEventListener('popstate',check);};
 },[path,open,mounted]);
 return <>
 <button ref={button} type="button" className={'sc-button '+(danger?'sc-button-danger':primary?'sc-button-primary':'sc-button-secondary')} aria-haspopup="dialog" onClick={openFromClick}>{trigger}</button>
 {mounted&&open&&createPortal(<dialog ref={dialog} data-sc-panel className={'sc-editor-dialog sc-editor-'+variant+(danger&&variant==='modal'?' sc-editor-confirm':'')} aria-labelledby={titleId} onCancel={e=>{e.preventDefault();close();}} onPointerDownCapture={suppressOpeningPointer} onClickCapture={suppressOpeningPointer} onDoubleClickCapture={suppressOpeningPointer}>
  <div className="sc-editor-inner">
   <header className="sc-editor-header"><h2 id={titleId}>{title}</h2><button ref={closeButton} type="button" className="sc-icon-button" aria-label="Chiudi pannello" onClick={e=>{if(e.detail>0&&performance.now()-openedAt.current<500&&openingPoint.current&&Math.hypot(e.clientX-openingPoint.current.x,e.clientY-openingPoint.current.y)<12)return;close();}}><Icon name="close"/></button></header>
   <div className="sc-editor-body">{children}</div>
  </div>
 </dialog>,document.body)}
 </>;
}
export function Modal(props:Omit<Props,'variant'>){return <Drawer {...props} variant="modal"/>;}
export function ConfirmDialog(props:Omit<Props,'variant'|'danger'>){return <Drawer {...props} variant="modal" danger/>;}
