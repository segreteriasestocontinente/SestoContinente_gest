'use client';
import {useEffect,useRef,useState} from 'react';
type Api={render:(element:HTMLElement,options:Record<string,unknown>)=>string;remove:(id:string)=>void};
type TurnstileWindow=Window&{turnstile?:Api};
let scriptPromise:Promise<Api>|null=null;
function loadScript(){
 const browser=window as TurnstileWindow;
 if(browser.turnstile)return Promise.resolve(browser.turnstile);
 if(scriptPromise)return scriptPromise;
 scriptPromise=new Promise<Api>((resolve,reject)=>{
  const script=document.createElement('script');
  script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.async=true;
  const timer=window.setTimeout(()=>fail(),20000);
  function fail(){window.clearTimeout(timer);script.remove();scriptPromise=null;reject(new Error('Turnstile unavailable'));}
  script.onerror=fail;
  script.onload=()=>{window.clearTimeout(timer);if(browser.turnstile)resolve(browser.turnstile);else fail();};
  document.head.appendChild(script);
 });
 return scriptPromise;
}
export default function TurnstileChallenge({siteKey,onToken,attempt,onRetry}:{siteKey:string;onToken:(value:string)=>void;attempt:number;onRetry:()=>void}){
 const host=useRef<HTMLDivElement>(null);
 const [failed,setFailed]=useState(false);
 useEffect(()=>{
  let disposed=false,version=0,id:string|undefined,api:Api|undefined;
  const node=host.current;if(!node)return;
  const details=node.closest('details');
  const stop=()=>{version++;if(id!==undefined){try{api?.remove(id);}catch{}id=undefined;}onToken('');};
  const start=()=>{
   if(disposed||details&&!details.open)return;
   const current=++version;
   loadScript().then(instance=>{
    if(disposed||current!==version)return;
    api=instance;
    const valid=()=>!disposed&&current===version;
    id=api.render(node,{sitekey:siteKey,size:'flexible',language:'it',appearance:'interaction-only','response-field':false,
     callback:(token:string)=>{if(valid()){setFailed(false);onToken(token);}},
     'expired-callback':()=>{if(valid())onToken('');},
     'timeout-callback':()=>{if(valid()){onToken('');setFailed(true);}},
     'error-callback':()=>{if(valid()){onToken('');setFailed(true);}},
     'unsupported-callback':()=>{if(valid()){onToken('');setFailed(true);}}
    });
   }).catch(()=>{if(!disposed&&current===version){onToken('');setFailed(true);}});
  };
  const toggle=()=>{stop();if(details?.open)start();};
  details?.addEventListener('toggle',toggle);
  start();
  return()=>{disposed=true;details?.removeEventListener('toggle',toggle);stop();};
 },[siteKey,onToken,attempt]);
 return <div data-auth-challenge className="sc-auth-challenge" style={{minWidth:0,maxWidth:'100%'}}><div ref={host}/>{failed&&<div role="status"><p>Verifica di sicurezza non disponibile. Riprova o contatta la segreteria.</p><button type="button" onClick={()=>{setFailed(false);onRetry();}}>Riprova verifica</button></div>}</div>;
}
