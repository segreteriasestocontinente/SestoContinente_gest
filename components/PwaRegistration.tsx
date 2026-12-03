'use client';
import {useEffect} from 'react';
export default function PwaRegistration(){
 useEffect(()=>{if(window.isSecureContext&&'serviceWorker' in navigator){navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'}).catch(()=>{/* Browser without PWA support keeps the ordinary web experience. */});}},[]);
 return null;
}
