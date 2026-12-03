/* Network-only PWA. No CacheStorage, IndexedDB, tokens, private data or offline replay. */
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
 const request=event.request;
 if(request.method!=='GET'||request.mode!=='navigate'||new URL(request.url).origin!==self.location.origin)return;
 event.respondWith(fetch(request,{cache:'no-store'}).catch(()=>new Response('<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connessione non disponibile</title><body><main><h1>Connessione non disponibile</h1><p>Per proteggere i dati, il gestionale non mostra informazioni riservate offline.</p><a href="/accedi">Riprova online</a></main></body></html>',{status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; base-uri 'none'; frame-ancestors 'none'"}})));
});
