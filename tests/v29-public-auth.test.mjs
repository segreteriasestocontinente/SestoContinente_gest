import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
// These unit fixtures describe the legacy env-based config; managed legal is exercised in its own local E2E.
process.env.SESTO_LEGAL_MANAGED='false';
function load(path,deps={}){
 const js=ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const exports={};new Function('exports','require',js)(exports,id=>deps[id]??require(id));return exports;
}
const input=load('lib/application-input.ts');
const form=(data)=>{const f=new FormData();for(const [k,v] of Object.entries(data))f.set(k,v);return f;};
const redirect=path=>{throw Error('redirect:'+path);};
test('Date reali, calendario italiano e compimento dei 18 anni',()=>{
 assert.equal(input.todayRome(new Date('2026-11-25T23:30:00Z')),'2026-11-26');
 for(const d of ['','2026-02-30','2026-13-01','1899-12-31','2026-11-27'])assert.equal(input.validBirthDate(d,'2026-11-26'),false,d);
 assert.equal(input.validBirthDate('2008-02-29','2026-11-26'),true);
 assert.equal(input.minorAge('2008-11-26','2026-11-26'),false);
 assert.equal(input.minorAge('2008-11-27','2026-11-26'),true);
 assert.equal(input.minorAge('2008-02-29','2026-02-28'),true);
 assert.equal(input.minorAge('2008-02-29','2026-03-01'),false);
});
test('Consenso checkbox: assenza non è consenso, legacy non trasformato in sì',()=>{
 assert.equal(input.imageChoice(form({immagini_checkbox:'1'})),'no');
 assert.equal(input.imageChoice(form({immagini_checkbox:'1',immagini:'si'})),'si');
 assert.equal(input.imageChoice(form({immagini_checkbox:'1',immagini:'invalid'})),'invalid');
 assert.equal(input.imageChoice(form({})),'');
 assert.equal(input.consentStatus(null),'Consenso storico non acquisito');
 assert.equal(input.consentStatus(false,false),'Consenso non prestato');
 assert.equal(input.consentStatus(false,true),'Consenso revocato');
 assert.equal(input.consentStatus(true,true),'Consenso acquisito');
 const c=read('components/SceltaImmagini.tsx');assert.match(c,/type="checkbox" name="immagini" value="si" defaultChecked=\{value===true\}/);assert.doesNotMatch(c,/type="radio"|required/);
});
function mock({auth={},legal={configured:true,testMode:false,statutoVersion:'1',privacyVersion:'1'},prior=null,user={id:'11111111-1111-4111-8111-111111111111',email_confirmed_at:'confirmed'},rpcError=null}={}){
 const calls=[];const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:prior,error:null})};
 const db={auth,from:()=>q,rpc:async(name,payload)=>{calls.push({name,payload});return {error:rpcError};}};
 const actions=load('app/actions.ts',{
  '@/lib/application-input':input,'@/lib/registrazione':{informativaRegistrazione:()=>({url:'https://example.test/privacy',versione:'1',test:false})},'@/lib/scelte':{versioneImmagini:'1'},'@/lib/codice-fiscale':{validaCF:()=>true},
  'next/navigation':{redirect},'next/cache':{revalidatePath:()=>{}},'@/lib/supabase/server':{createClient:async()=>db},'@/lib/security':{requireUser:async()=>({supabase:db,user})},
  '@/lib/application-config':{applicationLegalConfig:()=>legal,isTestApplication:r=>String(r.versione_privacy).startsWith('TEST-')},'@/lib/application-review':{},'@/lib/verifica-anagrafica':{},'@/lib/province-comuni':load('lib/province-comuni.ts')
 });return {actions,calls};
}
test('Registrazione: privacy obbligatoria e checkbox facoltativa negativa; password opaca',async()=>{
 const writes=[],m=mock({auth:{signUp:async v=>{writes.push(v);return {data:{session:null},error:null};}}});
 const old=process.env.NEXT_PUBLIC_SITE_URL;process.env.NEXT_PUBLIC_SITE_URL='https://example.test';
 try{
  const base={email:'USER@example.test',password:' password 123 ',confirm:' password 123 ',immagini_checkbox:'1',privacy_versione_vista:'1',immagini_versione_vista:'1'};
  assert.ok((await m.actions.registerAction(form(base))).error);assert.equal(writes.length,0);
  assert.deepEqual(await m.actions.registerAction(form({...base,presa_visione:'on'})),{next:'/registrati?ok=verifica'});
  assert.equal(writes[0].password,base.password);assert.equal(writes[0].options.data.immagini,'no');
  assert.deepEqual(await m.actions.registerAction(form({...base,presa_visione:'on',immagini:'si'})),{next:'/registrati?ok=verifica'});
  assert.equal(writes[1].options.data.immagini,'si');
 }finally{if(old===undefined)delete process.env.NEXT_PUBLIC_SITE_URL;else process.env.NEXT_PUBLIC_SITE_URL=old;}
});
test('Login non verificato, recovery e resend senza confermare esistenza account',async()=>{
 const calls=[],m=mock({auth:{signInWithPassword:async()=>({error:{code:'email_not_confirmed'}}),resetPasswordForEmail:async(email,options)=>{calls.push({email,options});return {error:null};},resend:async data=>{calls.push(data);return {error:null};}}});
 assert.match((await m.actions.loginAction(form({email:'a@example.test',password:'x'}))).error,/Verifica prima/);
 const old=process.env.NEXT_PUBLIC_SITE_URL;process.env.NEXT_PUBLIC_SITE_URL='https://example.test';
 try{assert.match((await m.actions.recoverAction(form({email:'a@example.test'}))).notice,/Se l’account esiste/);
 assert.match((await m.actions.resendVerificationAction(form({email:'a@example.test'}))).notice,/Se l’account richiede/);
 assert.equal(calls[0].options.redirectTo,'https://example.test/auth/callback?next=%2Fnuova-password');assert.equal(calls[1].type,'signup');
 }finally{if(old===undefined)delete process.env.NEXT_PUBLIC_SITE_URL;else process.env.NEXT_PUBLIC_SITE_URL=old;}
});
const base={nome:'Mario',cognome:'Rossi',data_nascita:'2000-01-01',luogo_nascita:'Roma',stato_nascita:'Italia',indirizzo:'Via di prova',cap:'00100',comune:'Roma',telefono:'123456789',flag_statuto:'on',flag_privacy:'on',immagini_checkbox:'1',privacy_versione_vista:'1',statuto_versione_vista:'1',immagini_versione_vista:'1',immagini_scelta_attesa:'',intent:'invia'};
test('Adesione: minore richiede tutore, adulto non trasmette tutore residuo, consenso negativo ammesso',async()=>{
 const m=mock();
 assert.ok((await m.actions.saveApplicationAction(form({...base,data_nascita:'2020-01-01'}))).error);assert.equal(m.calls.length,0);
 assert.ok((await m.actions.saveApplicationAction(form({...base,data_nascita:'2020-01-01',nome_tutore:'Anna',cognome_tutore:'Rossi',parentela_tutore:'altro'}))).error);
 const ok=await m.actions.saveApplicationAction(form({...base,data_nascita:'2020-01-01',nome_tutore:'Anna',cognome_tutore:'Rossi',parentela_tutore:'Madre'}));
 assert.equal(ok.next,'/richiesta/stato?msg=inviata');assert.equal(m.calls[0].name,'salva_domanda_v20');assert.equal(m.calls[0].payload.p_flag_immagini,false);assert.equal(m.calls[0].payload.p_parentela_tutore,'Madre');
 await m.actions.saveApplicationAction(form({...base,nome_tutore:'Anna',cognome_tutore:'Rossi',parentela_tutore:'Madre',intent:'bozza'}));assert.equal(m.calls[1].payload.p_nome_tutore,'');assert.equal(m.calls[1].payload.p_invia,false);
});
test('Adesione: documenti mancanti, email non verificata e mode mismatch bloccano scrittura',async()=>{
 for(const m of [mock({legal:{configured:false,testMode:false}}),mock({user:{id:'x',email_confirmed_at:null}}),mock({prior:{versione_privacy:'TEST-COLLAUDO-1'}})]){
  assert.ok((await m.actions.saveApplicationAction(form(base))).error);assert.equal(m.calls.length,0);
 }
 const m=mock({rpcError:{code:'23514'}});assert.ok((await m.actions.saveApplicationAction(form(base))).error);assert.equal(m.calls.length,1);
});
test('UI: riepilogo prima dell’invio, bozze separate e aree autorizzate',()=>{
 const s=read('components/ApplicationForm.tsx');assert.match(s,/if\(draft\)\{await persist/);assert.match(s,/setReview\(data\)/);assert.match(s,/Conferma e invia alla segreteria/);assert.match(s,/markFormSaved\(form\)/);assert.match(s,/disabled=\{!minor\}/);
 const home=read('app/page.tsx');assert.match(home,/!access\.signedIn\?/);for(const role of ['personal','staff','instructor'])assert.match(home,new RegExp('access\\.'+role+'&&'));
 for(const path of ['app/accedi/page.tsx','app/registrati/page.tsx'])assert.match(read(path),/if\(access\.enabled\)redirect\('\/smista'\)/);
 assert.match(read('components/PasswordField.tsx'),/visible\?'text':'password'/);assert.match(read('components/AuthForm.tsx'),/busy\.current/);
});

test('Versione documenti: la nuova UI non accetta silenziosamente documenti aggiornati',async()=>{
 const m=mock();
 assert.match((await m.actions.saveApplicationAction(form({...base,statuto_versione_vista:'vecchia',privacy_versione_vista:'1'}))).error,/aggiornati/);
 assert.equal(m.calls.length,0);
 const ok=await m.actions.saveApplicationAction(form({...base,statuto_versione_vista:'1',privacy_versione_vista:'1'}));
 assert.equal(ok.next,'/richiesta/stato?msg=inviata');
 assert.match(read('app/richiesta/nuova/page.tsx'),/request\.versione_statuto===legal\.statutoVersion&&request\.flag_statuto/);
});
test('Revoca: checkbox deselezionata usa il confronto della scelta corrente e conserva la versione',async()=>{
 const calls=[];const m=load('app/area-personale/profilo/immagini.ts',{
  '@/lib/application-input':input,'@/lib/scelte':{versioneImmagini:'Foto e video · 1'},'@/lib/application-config':{applicationLegalConfig:()=>({testMode:false})},
  '@/lib/security':{requireUser:async()=>({user:{id:'x'},supabase:{rpc:async(name,payload)=>{calls.push({name,payload});return {error:null};}}})},'next/cache':{revalidatePath:()=>{}}
 });
 await m.cambiaScelta(form({immagini_checkbox:'1',immagini_versione_vista:'Foto e video · 1',immagini_scelta_attesa:'42'}));
 assert.deepEqual(calls,[{name:'scegli_immagini_verificata',payload:{p_scelta:false,p_versione:'Foto e video · 1',p_scelta_attesa:'42'}}]);
});

test('Logout: successo soltanto dopo signOut, errore distinto; nuova password conserva spazi',async()=>{
 const passwords=[],m=mock({auth:{signOut:async()=>({error:null}),updateUser:async p=>{passwords.push(p.password);return {error:null};}}});
 await assert.rejects(m.actions.logoutAction(),/redirect:\/accedi\?msg=uscita/);
 const fail=mock({auth:{signOut:async()=>({error:{code:'unknown'}})}});
 await assert.rejects(fail.actions.logoutAction(),/redirect:\/\?msg=uscita_non_riuscita/);
 assert.ok((await m.actions.newPasswordAction(form({password:' password 123 ',confirm:'password 123'}))).error);
 assert.equal(passwords.length,0);
 assert.deepEqual(await m.actions.newPasswordAction(form({password:' password 123 ',confirm:' password 123 '})),{next:'/smista'});
 assert.deepEqual(passwords,[' password 123 ']);
});
test('Callback: verifica e recupero interni, link non valido e redirect esterni bloccati',async()=>{
 let failed=false;const codes=[];
 const {GET}=load('app/auth/callback/route.ts',{'next/server':{NextResponse:{redirect:url=>({url:url.href})}},'@/lib/supabase/server':{createClient:async()=>({auth:{exchangeCodeForSession:async code=>{codes.push(code);return {error:failed?{}:null};}}})}});
 const request=(next,code='synthetic-code')=>{const url=new URL('https://example.test/auth/callback');if(next!==null)url.searchParams.set('next',next);if(code)url.searchParams.set('code',code);return {url:url.href,nextUrl:url};};
 assert.equal((await GET(request('/nuova-password'))).headers.get('location'),'/nuova-password');
 assert.equal((await GET(request('/richiesta/nuova'))).headers.get('location'),'/richiesta/nuova');
 for(const next of ['/a/..//evil.example','//evil.example','/\\evil.example','https://evil.example/','/\u0000evil.example'])assert.equal((await GET(request(next))).headers.get('location'),'/richiesta/nuova');
 failed=true;
 assert.equal((await GET(request('/nuova-password'))).headers.get('location'),'/accedi?msg=recupero_scaduto');
 assert.equal((await GET(request('/richiesta/nuova',''))).headers.get('location'),'/accedi?msg=verifica');
 assert.ok(codes.length>=7);
});

test('Dichiarazioni: la versione mancante e la scelta obsoleta impediscono il salvataggio',async()=>{
 const m=mock();
 const missing=form(base);missing.delete('privacy_versione_vista');
 assert.match((await m.actions.saveApplicationAction(missing)).error,/aggiornati/);assert.equal(m.calls.length,0);
 const missingChoice=form(base);missingChoice.delete('immagini_scelta_attesa');
 assert.match((await m.actions.saveApplicationAction(missingChoice)).error,/non verificabile/);assert.equal(m.calls.length,0);
 const stale=mock({rpcError:{code:'P3508'}});
 assert.match((await stale.actions.saveApplicationAction(form({...base,immagini_scelta_attesa:'42'}))).error,/cambiata/);
 assert.equal(stale.calls[0].payload.p_scelta_attesa,'42');
});

test('Recovery: normalizzazione indirizzo, callback canonico e risposte indistinguibili',async()=>{
 const old=process.env.NEXT_PUBLIC_SITE_URL;
 process.env.NEXT_PUBLIC_SITE_URL='https://example.test/';
 const calls=[],warnings=[],oldWarn=console.warn;console.warn=(...args)=>warnings.push(args);
 try{
  const result=async error=>mock({auth:{resetPasswordForEmail:async(email,options)=>{calls.push({email,options});if(error==='network')throw Error('private details');return {error};}}}).actions.recoverAction(form({email:' USER@example.test '}));
  const ok=await result(null);
  assert.match(ok.notice,/Se l’account esiste/);
  assert.match(ok.notice,/stesso browser e dispositivo/);
  for(const error of [{code:'user_not_found',status:404},{code:'email_address_not_authorized',status:403},{code:'over_email_send_rate_limit',status:429},{code:'unexpected_failure',status:500},'network'])assert.deepEqual(await result(error),ok);
  for(const call of calls)assert.deepEqual(call,{email:'user@example.test',options:{redirectTo:'https://example.test/auth/callback?next=%2Fnuova-password'}});
  assert.equal(warnings.length,5);
  assert.doesNotMatch(JSON.stringify(warnings),/user@example\.test|private details/i);
  const m=mock({auth:{resetPasswordForEmail:async()=>{throw Error('must not send');}}});
  assert.equal((await m.actions.recoverAction(form({email:'not-an-email'}))).field,'email');
  delete process.env.NEXT_PUBLIC_SITE_URL;
  assert.ok((await m.actions.recoverAction(form({email:'user@example.test'}))).error);
 }finally{
  console.warn=oldWarn;
  if(old===undefined)delete process.env.NEXT_PUBLIC_SITE_URL;else process.env.NEXT_PUBLIC_SITE_URL=old;
 }
});
test('Recovery: alias non canoniche rimandano al dominio configurato, senza invio cross-origin',()=>{
 const page=read('app/accedi/page.tsx');
 assert.match(page,/requestHeaders\.get\('host'\)\?\.toLowerCase\(\)!==site\.host\.toLowerCase\(\)/);
 assert.match(page,/new URL\('\/accedi\?recupero=1',site\.origin\)/);
 assert.match(page,/canonicalRecoveryUrl\?<.*href=\{canonicalRecoveryUrl\}/);
 assert.match(page,/open=\{recupero==='1'\|\|undefined\}/);
});

test('Login riuscito restituisce la destinazione senza generare un segnale di redirect',async()=>{
 const calls=[],m=mock({auth:{signInWithPassword:async payload=>{calls.push(payload);return {data:{session:{user:{id:'test'}}},error:null};}}});
 assert.deepEqual(await m.actions.loginAction(form({email:' USER@example.test ',password:' password 123 '})),{next:'/smista'});
 assert.deepEqual(calls,[{email:'user@example.test',password:' password 123 '}]);
 for(const result of [{data:{session:null},error:null},{data:{session:null},error:{code:'invalid_credentials'}}]){
  const failure=mock({auth:{signInWithPassword:async()=>result}});
  const actual=await failure.actions.loginAction(form({email:'user@example.test',password:'not-real'}));
  assert.ok(actual.error);assert.equal(actual.next,undefined);
 }
});
test('AuthForm: successo mantiene il pulsante occupato e non mostra errori; rifiuto mostra errore',async()=>{
 const source=read('components/AuthForm.tsx');
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 async function simulate(action){
  const events=[],state=[];
  const react={useId:()=> 'test',useEffect:()=>{},useRef:value=>({current:value}),useState:value=>{const i=state.length;state.push(value);return [value,v=>{state[i]=v;events.push([i,v]);}];}};
  const jsx=(type,props)=>({type,props});
  const deps={'react':react,'react/jsx-runtime':{jsx,jsxs:jsx},'@/components/ui/Primitives':{Button:'button',Alert:'alert'},'@/components/TurnstileChallenge':{default:'challenge'}};
  const exports={};
  const data=form({email:'user@example.test',password:'synthetic'});
  const browser={location:{replace:path=>events.push(['navigate',path])}};
  new Function('exports','require','window','FormData',js)(exports,id=>deps[id]??require(id),browser,function(){return data;});
  const node=exports.default({action,children:null,label:'Accedi',pendingLabel:'Accesso in corso…'});
  await node.props.onSubmit({preventDefault(){},currentTarget:{}});
  return {events,state};
 }
 const success=await simulate(async()=>({next:'/smista'}));
 assert.ok(success.events.some(([key,value])=>key==='navigate'&&value==='/smista'));
 assert.equal(success.state[1],true);assert.equal(success.state[2],'');
 const registered=await simulate(async()=>({next:'/registrati?ok=verifica'}));
 assert.ok(registered.events.some(([key,value])=>key==='navigate'&&value==='/registrati?ok=verifica'));
 assert.equal(registered.state[2],'');
 const external=await simulate(async()=>({next:'https://example.invalid'}));
 assert.ok(!external.events.some(([key])=>key==='navigate'));
 const failed=await simulate(async()=>({error:'Credenziali non corrette'}));
 assert.equal(failed.state[2],'Credenziali non corrette');assert.equal(failed.state[1],false);
 assert.ok(!failed.events.some(([key])=>key==='navigate'));
 const unavailable=await simulate(async()=>{throw Error('network');});
 assert.equal(unavailable.state[2],'Operazione non completata. Riprova.');assert.equal(unavailable.state[1],false);
});

test('Login endpoint: same-origin only, no caching, one explicit navigation target',async()=>{
 const calls=[];
 const {POST}=load('app/auth/login/route.ts',{'@/app/actions':{loginAction:async f=>{calls.push(f.get('email'));return {next:'/smista'};}}});
 const request=(origin,site='same-origin')=>new Request('https://example.test/auth/login',{method:'POST',headers:{host:'example.test',...(origin?{origin}:{}),'sec-fetch-site':site},body:form({email:'synthetic@example.test',password:'synthetic'})});
 for(const r of [request('https://evil.example'),request(null),request('https://example.test','cross-site'),request('http://example.test')]){
  assert.equal((await POST(r)).status,403);
 }
 assert.equal(calls.length,0);
 const ok=await POST(request('https://example.test'));
 assert.equal(ok.status,200);assert.equal(ok.headers.get('cache-control'),'private, no-store');
 assert.deepEqual(await ok.json(),{next:'/smista'});assert.equal(calls.length,1);
 assert.match(read('app/accedi/page.tsx'),/action=\{loginAction\} loginEndpoint/);
 assert.match(read('components/AuthForm.tsx'),/fetch\('\/auth\/login'/);
});

test('AUTH-HARDENING: distingue indisponibilità e throttling senza registrare dati personali',async()=>{
 const warnings=[],original=console.warn;console.warn=(...v)=>warnings.push(v);
 try{
  for(const [providerError,expected,category] of [
   [{name:'AuthRetryableFetchError',status:0,message:'private@example.test'},/temporaneamente non disponibile/,'provider_unavailable'],
   [{status:503,message:'private@example.test'},/temporaneamente non disponibile/,'provider_unavailable'],
   [{status:429,message:'private@example.test'},/Troppi tentativi/,'rate_limited'],
   [{code:'invalid_credentials',status:400,message:'private@example.test'},/Email o password/,'credentials_rejected']
  ]){
   const m=mock({auth:{signInWithPassword:async()=>({data:{session:null},error:providerError})}});
   const result=await m.actions.loginAction(form({email:'private@example.test',password:'synthetic-secret'}));
   assert.match(result.error,expected);assert.equal(result.next,undefined);
   assert.equal(warnings.at(-1)[1].category,category);
  }
  assert.doesNotMatch(JSON.stringify(warnings),/private@example\.test|synthetic-secret/);
 }finally{console.warn=original;}
});
test('AUTH-HARDENING: traccia il POST prima del provider e le eccezioni senza dati sensibili',async()=>{
 const logs=[],original=console.info;console.info=(...v)=>logs.push(v);
 try{
  const {POST}=load('app/auth/login/route.ts',{'@/app/actions':{loginAction:async()=>{throw Error('private@example.test synthetic-secret');}}});
  const response=await POST(new Request('https://example.test/auth/login',{method:'POST',headers:{host:'example.test',origin:'https://example.test','sec-fetch-site':'same-origin'},body:form({email:'private@example.test',password:'synthetic-secret'})}));
  assert.equal(response.status,503);
  const ref=response.headers.get('x-auth-reference');assert.match(ref,/^[0-9a-f-]{36}$/);
  assert.deepEqual(logs.map(v=>v[1].stage),['received','provider_start','exception']);
  assert.ok(logs.every(v=>v[1].reference===ref));
  assert.doesNotMatch(JSON.stringify(logs),/private@example\.test|synthetic-secret/);
 }finally{console.info=original;}
});

test('AUTH-011: login endpoint preserves provider throttling and unavailability HTTP status',async()=>{
 for(const [error,status] of [[{status:429,code:'over_request_rate_limit'},429],[{status:503},503]]){
  const m=mock({auth:{signInWithPassword:async()=>({data:{session:null},error})}});
  const {POST}=load('app/auth/login/route.ts',{'@/app/actions':{loginAction:m.actions.loginAction}});
  const response=await POST(new Request('https://example.test/auth/login',{method:'POST',headers:{host:'example.test',origin:'https://example.test','sec-fetch-site':'same-origin'},body:form({email:'synthetic@example.test',password:'synthetic'})}));
  assert.equal(response.status,status);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  const body=await response.json();assert.ok(body.error);assert.equal(body.next,undefined);assert.equal(body.httpStatus,undefined);
 }
});
test('AUTH-012: recovery callback handles provider exceptions and temporary failures without leaking codes',async()=>{
 const url=new URL('https://example.test/auth/callback?next=%2Fnuova-password&code=synthetic-secret');
 const original=console.warn,warnings=[];console.warn=(...v)=>warnings.push(v);
 try{
  for(const exchange of [async()=>{throw Error('synthetic-secret');},async()=>({error:{status:503}}),async()=>({error:{name:'AuthRetryableFetchError',status:0}})]){
   const {GET}=load('app/auth/callback/route.ts',{'@/lib/supabase/server':{createClient:async()=>({auth:{exchangeCodeForSession:exchange}})}});
   const response=await GET({url:url.href,nextUrl:url});
   assert.equal(response.status,303);
   assert.equal(response.headers.get('location'),'/accedi?msg=auth_temporanea');
   assert.equal(response.headers.get('cache-control'),'private, no-store');
  }
  assert.doesNotMatch(JSON.stringify(warnings),/synthetic-secret/);
 }finally{console.warn=original;}
});

test('AUTH-021 Turnstile: all four actions fail closed without token and forward it once',async()=>{
 const saved={...process.env};const calls=[];
 process.env.SC_TURNSTILE_ENABLED='true';process.env.SC_TURNSTILE_SITE_KEY='synthetic-real-site-key';process.env.NEXT_PUBLIC_SITE_URL='https://example.test';
 try{
 const auth={signInWithPassword:async p=>{calls.push(p.options);return {data:{session:{}},error:null};},signUp:async p=>{calls.push(p.options);return {data:{session:null},error:null};},resetPasswordForEmail:async(e,p)=>{calls.push(p);return {error:null};},resend:async p=>{calls.push(p.options);return {error:null};}};
 const m=mock({auth}),payload={email:'user@example.test',password:'synthetic password',confirm:'synthetic password',presa_visione:'on',privacy_versione_vista:'1',immagini_versione_vista:'1',immagini_checkbox:'1'};
 for(const action of [m.actions.loginAction,m.actions.registerAction,m.actions.recoverAction,m.actions.resendVerificationAction]){
  assert.match((await action(form(payload))).error,/verifica di sicurezza/i);
  const duplicate=form({...payload,captchaToken:'synthetic'});duplicate.append('captchaToken','duplicate');assert.ok((await action(duplicate)).error);
 }
 assert.equal(calls.length,0);
 for(const action of [m.actions.loginAction,m.actions.registerAction,m.actions.recoverAction,m.actions.resendVerificationAction])assert.equal((await action(form({...payload,captchaToken:'synthetic-token'}))).error,undefined);
 assert.equal(calls.length,4);for(const call of calls)assert.equal(call.captchaToken,'synthetic-token');
 delete process.env.SC_TURNSTILE_SITE_KEY;
 assert.match((await m.actions.loginAction(form(payload))).error,/temporaneamente/);
 process.env.SC_TURNSTILE_SITE_KEY='1x00000000000000000000AA';
 assert.equal((await m.actions.authCaptchaConfig()).siteKey,null);
 process.env.SC_TURNSTILE_ENABLED='false';
 assert.equal((await m.actions.loginAction(form(payload))).next,'/smista');
 assert.equal(calls.at(-1),undefined);
 }finally{for(const key of ['SC_TURNSTILE_ENABLED','SC_TURNSTILE_SITE_KEY','NEXT_PUBLIC_SITE_URL']){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}}
});
