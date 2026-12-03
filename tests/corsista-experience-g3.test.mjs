import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
const require=createRequire(import.meta.url),ts=require('typescript');
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const load=p=>{const exp={};new Function('exports',ts.transpileModule(read(p),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText)(exp);return exp;};
test('UX08 existing event identity, topic grouping, internal destinations and external privacy',()=>{
 const n=load('lib/account-notifications.ts'),a={id:'a',tipo:'riserva_corso'},b={id:'b',tipo:'sollecito_certificato'};
 assert.equal(n.groupNotifications([a,a,b]).flatMap(g=>g.items).length,2);
 assert.equal(n.groupNotifications([a,b]).length,2);
 assert.equal(n.personalNotificationDestination('riserva_corso').href,'/area-personale/corsi?tab=iscrizioni');
 assert.equal(n.personalNotificationDestination('https://evil.invalid'),null);
 assert.equal(n.automaticEmailAllowed({sc_auto_email:false},'2026-12-01'),false);
 assert.equal(n.automaticEmailAllowed({sc_auto_email:true,sc_auto_email_since:'2026-12-02'},'2026-12-01'),false);
 assert.equal(n.automaticEmailAllowed({},'2026-12-01'),true);
 assert.match(read('supabase/migrations/20261111210200_gestionale_completo.sql'),/unique\(utente_id,tipo,riferimento\)/i);
 const cron=read('app/api/cron/promemoria/route.ts');assert.match(cron,/automaticEmailAllowed\(u.user_metadata,n.creata_il\)/);assert.match(cron,/subject:externalNotificationSubject,body:externalNotificationBody/);assert.doesNotMatch(cron,/subject:n.titolo/);
 const inbox=read('app/notifiche/page.tsx'),action=read('app/notifiche/actions.ts');assert.match(inbox,/eq\('utente_id',user.id\)/);assert.match(inbox,/not\('letta_il','is',null\)/);assert.match(action,/eq\('utente_id',user.id\)/);assert.match(action,/auth.updateUser\(\{data:metadata\}\)/);
});
test('UX09 worker is network-only, private failure fallback is generic; no push or private cache',async()=>{
 const handlers={},self={location:{origin:'https://example.test'},addEventListener:(name,fn)=>handlers[name]=fn,skipWaiting(){},clients:{claim(){}}};
 let network=0;vm.runInNewContext(read('public/sw.js'),{self,URL,Response,fetch:async()=>{network++;throw Error('offline');}});
 let result;handlers.fetch({request:{method:'GET',mode:'navigate',url:'https://example.test/area-personale'},respondWith:p=>result=p});const response=await result;assert.equal(response.status,503);assert.match(await response.text(),/Connessione non disponibile/);assert.equal(network,1);
 for(const req of [{method:'POST',mode:'navigate',url:'https://example.test/area-personale'},{method:'GET',mode:'cors',url:'https://example.test/api'},{method:'GET',mode:'navigate',url:'https://other.test/'}])handlers.fetch({request:req,respondWith(){assert.fail('worker intercepted non-navigation request');}});
 assert.doesNotMatch(read('public/sw.js'),/caches\.|indexedDB|showNotification|addEventListener\('push'/);
 const manifest=read('app/manifest.ts');assert.match(manifest,/display:'standalone'/);assert.match(manifest,/192x192/);assert.match(manifest,/512x512/);assert.match(read('components/AuthSessionSync.tsx'),/pageshow/);
});
