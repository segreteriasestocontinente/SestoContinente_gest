'use client';
import {useEffect} from 'react';

// Only an opaque change marker is shared. Never store account IDs, tokens or passwords.
const KEY='sc-auth-logout-marker';
function readMarker(){try{return localStorage.getItem(KEY);}catch{return null;}}

export default function AuthSessionSync({signedIn,path}:{signedIn:boolean;path:string}){
 useEffect(()=>{
  if(!signedIn){
   // The server sets msg=uscita only after successful signOut.
   if(path==='/accedi'&&new URLSearchParams(location.search).get('msg')==='uscita'){
    try{localStorage.setItem(KEY,crypto.randomUUID());}catch{}
   }
   return;
  }
  const initial=readMarker();
  let refreshing=false;
  const refresh=()=>{
   if(refreshing)return;
   refreshing=true;
   // Hide already rendered private content while the server revalidates the session.
   document.documentElement.style.visibility='hidden';
   location.reload();
  };
  const changed=()=>{if(readMarker()!==initial)refresh();};
  const storage=(event:StorageEvent)=>{if(event.key===KEY&&event.newValue!==initial)refresh();};
  const visible=()=>{if(document.visibilityState==='visible')changed();};
  const restored=(event:PageTransitionEvent)=>{if(event.persisted)refresh();};
  window.addEventListener('storage',storage);
  window.addEventListener('pageshow',restored);
  document.addEventListener('visibilitychange',visible);
  return()=>{
   window.removeEventListener('storage',storage);
   window.removeEventListener('pageshow',restored);
   document.removeEventListener('visibilitychange',visible);
  };
 },[signedIn,path]);
 return null;
}
