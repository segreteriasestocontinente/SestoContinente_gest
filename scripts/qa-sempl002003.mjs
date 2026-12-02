// SEMPL002/003 focused approval and continuity; synthetic local environment only.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createClient} from '@supabase/supabase-js';
import pg from 'pg';
const e=process.env,mode=process.argv[2],url=new URL(e.NEXT_PUBLIC_SUPABASE_URL),dbUrl=new URL(e.QA_DB_URL);
assert.equal(e.QA_ISOLATED_ENV,'true');assert.equal(e.MEMBER_QA_LOCAL_ONLY,'1');
assert.equal(e.SC_STRUCTURAL_RPC+'/'+e.SC_STRUCTURAL_RPC_RELEASE,'false/false');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname)&&url.port==='54321'&&['127.0.0.1','localhost'].includes(dbUrl.hostname)&&dbUrl.port==='54322');
const db=new pg.Client({connectionString:dbUrl.href});await db.connect();
const client=key=>createClient(url.href,key,{auth:{persistSession:false,autoRefreshToken:false}}),service=client(e.SUPABASE_SERVICE_ROLE_KEY);
const ok=async p=>{const r=await p;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data;};
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const file=join(e.QA_WORK_DIR,'sempl005006-fixture.json');
const f=JSON.parse(await readFile(join(e.QA_WORK_DIR,'sempl008-fixture.json'),'utf8'));
async function login(account){const api=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);await ok(api.auth.signInWithPassword({email:account.email,password:account.password}));return api;}
async function person(tag){const id=randomUUID();await db.query("insert into public.persone(id,nome,cognome,data_nascita) values($1,'QA SEMPL',$2,'1990-01-01')",[id,tag+' '+id]);return id;}
const adhesion=async(person,season,state='da_perfezionare',verbale=null)=>val("insert into public.adesioni(persona_id,stagione_id,stato,verbale_cda_id) values($1,$2,$3,$4) returning id",[person,season,state,verbale]);
const readRow=id=>val("select to_jsonb(a) from public.adesioni a where id=$1",[id]);
async function unrelated(person){
 return val("select jsonb_build_object('persona',(select to_jsonb(p) from public.persone p where p.id=$1),'tesseramenti',(select jsonb_agg(to_jsonb(t) order by t.id) from public.tesseramenti t join public.adesioni a on a.id=t.adesione_id where a.persona_id=$1),'quote',(select jsonb_agg(to_jsonb(q) order by q.id) from public.quote_associative q where q.persona_id=$1),'pagamenti',(select jsonb_agg(to_jsonb(p) order by p.id) from public.pagamenti p where p.persona_id=$1),'certificati',(select jsonb_agg(to_jsonb(c) order by c.id) from public.certificati_medici c where c.persona_id=$1),'brevetti',(select jsonb_agg(to_jsonb(b) order by b.id) from public.brevetti_allievi b where b.persona_id=$1),'documenti',(select jsonb_agg(to_jsonb(d) order by d.id) from public.documenti d where d.persona_id=$1),'richieste',(select jsonb_agg(to_jsonb(r) order by r.id) from public.richieste r where r.persona_id=$1))",[person]);
}
async function linkedSnapshot(){
 const body=await val("select jsonb_build_object('adesione',(select to_jsonb(a)-'revisione_sempl' from public.adesioni a where a.id=$1),'tesseramenti',(select jsonb_agg(to_jsonb(t) order by t.id) from public.tesseramenti t where t.adesione_id=$1),'quote',(select jsonb_agg(to_jsonb(q) order by q.id) from public.quote_associative q where q.persona_id=$2 and q.stagione_id=$3),'pagamenti',(select jsonb_agg(to_jsonb(p) order by p.id) from public.pagamenti p where p.persona_id=$2),'iscrizioni',(select jsonb_agg(to_jsonb(i) order by i.id) from public.iscrizioni_corsi i where i.persona_id=$2),'documenti',(select jsonb_agg(to_jsonb(d) order by d.id) from public.documenti d where d.persona_id=$2))",[f.linked,f.accounts.socio.person,f.season]);
 const blob=await ok(service.storage.from('sesto-documenti').download(f.docPath));
 return {body,hash:createHash('sha256').update(Buffer.from(await blob.arrayBuffer())).digest('hex')};
}



const origin='http://127.0.0.1:3314',baseline='http://127.0.0.1:3315',detail=id=>'/gestionale/richieste/'+id;
const {chromium,webkit,expect}=await import('@playwright/test');
async function session(engine,viewport,host,role){
 const browser=await engine.launch(),context=await browser.newContext({viewport}),page=await context.newPage();
 try{
  await page.goto(host+'/accedi');await page.locator('input[name=email]').first().fill(f.accounts[role].email);await page.locator('input[name=password]').fill(f.accounts[role].password);
  await page.getByRole('button',{name:'Accedi',exact:true}).click();
  await page.waitForURL(u=>u.origin===host&&!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});return {browser,context,page};
 }catch(e){await browser.close();throw e;}
}
async function fixture(tag,{state='inviata',existing=false,valid=true}={}){
 const email=randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID();
 const {user}=await ok(service.auth.admin.createUser({email,password,email_confirm:true}));
 const surname='Collaudo '+randomUUID().slice(0,8),name='Mario',request=randomUUID();
 const cf=existing?'QATEST90A01H50'+tag+'X':null;
 let personId=null,adhesionId=null;
 if(existing){
  personId=await val("insert into public.persone(nome,cognome,data_nascita,codice_fiscale,email) values($1,$2,'1990-01-01',$3,$4) returning id",[name,surname,cf,email]);
  adhesionId=await adhesion(personId,f.season,'da_perfezionare');
 }
 const insert=()=>db.query("insert into public.richieste(id,utente_id,stato,nome,cognome,data_nascita,luogo_nascita,codice_fiscale,indirizzo,cap,comune,telefono,presa_visione,informativa_versione,flag_statuto,flag_privacy,versione_statuto,versione_privacy,inviata_il) values($1,$2,$3,$4,$5,'1990-01-01','Reggio Emilia',$6,'Via QA','42100','Reggio Emilia','000',$7,'QA',$7,$7,'QA','QA',now())",[request,user.id,state,name,surname,cf,valid]);
 if(valid){await insert();}
 else {
  // A new invalid submission MUST be rejected by the real guard. Only then
  // reconstruct a pre-v12 historical row in the disposable local database.
  await assert.rejects(insert(),err=>err.code==='P0001'&&/Dichiarazioni Statuto \/ informativa obbligatorie/.test(err.message));
  assert.equal(await val("select count(*)::int from public.richieste where id=$1",[request]),0);
  assert.equal(await val("select tgenabled::text from pg_trigger where tgrelid='public.richieste'::regclass and tgname='dichiarazioni_obbligatorie_v12'"),'O');
  await db.query('BEGIN');
  try{
   await db.query('ALTER TABLE public.richieste DISABLE TRIGGER dichiarazioni_obbligatorie_v12');
   await insert();
   await db.query('ALTER TABLE public.richieste ENABLE TRIGGER dichiarazioni_obbligatorie_v12');
   await db.query('COMMIT');
  }catch(err){await db.query('ROLLBACK');throw err;}
  assert.equal(await val("select tgenabled::text from pg_trigger where tgrelid='public.richieste'::regclass and tgname='dichiarazioni_obbligatorie_v12'"),'O');
  assert.equal(await val("select flag_statuto is false and flag_privacy is false from public.richieste where id=$1",[request]),true);
  console.log('PASS new invalid submission rejected; synthetic pre-v12 row restored with declarations guard enabled before all approval tests');
 }
 const row=await val("select jsonb_build_object('id',id,'stato',stato,'modificato_il',modificato_il) from public.richieste where id=$1",[request]);
 return {request,personId,adhesionId,row,email,password,user:user.id,name,surname};
}
const args=(x,changes={})=>({p_id:x.request,p_stato:x.row.stato,p_modificato:x.row.modificato_il,p_esito:'approvata',p_messaggio:null,p_nota:null,p_conferma:true,p_persona:x.personId,p_richiesta:randomUUID(),...changes});
const rpc=(api,data)=>api.rpc('decidi_domanda_sempl',data);
async function events(x){return (await db.query('select evento,attore_id from public.eventi_pratica where richiesta_id=$1 order by id',[x.request])).rows;}
async function position(id){
 return val("select jsonb_build_object('adesioni',(select jsonb_agg(to_jsonb(a) order by a.id) from public.adesioni a where a.persona_id=$1),'tesseramenti',(select count(*) from public.tesseramenti t join public.adesioni a on a.id=t.adesione_id where a.persona_id=$1),'pagamenti',(select count(*) from public.pagamenti where persona_id=$1),'quote',(select count(*) from public.quote_associative where persona_id=$1))",[id]);
}
try{
 assert.deepEqual(await linkedSnapshot(),f.before);
 const staff=await login(f.accounts.segreteria),admin=await login(f.accounts.amministratore),instructor=await login(f.accounts.istruttore),member=await login(f.accounts.socio),anon=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
 const existing=await fixture('2',{existing:true});
 const diagnostic=mode==='approved-diagnostic';
 const profile=mode==='approved-profile';
 const stable=mode==='approved-stable';
 const residual=mode==='approved-residual'||diagnostic||profile||stable;
 const bench=residual?null:await fixture('7',{state:'in_verifica'});
 if(residual){
  const before=await position(existing.personId);
  const approved=await ok(rpc(staff,args(existing)));
  assert.equal(approved.persona_id,existing.personId);assert.equal(approved.adesione_id,existing.adhesionId);assert.deepEqual(await position(existing.personId),before);
  const {browser,page}=await session(chromium,{width:1440,height:1000},origin,'segreteria');
  try{
   await page.goto(origin+detail(existing.request));
   const region=page.getByRole('region',{name:'Prossimo passaggio'});
   await expect(region).toBeVisible();
   await expect(region.getByText('da perfezionare',{exact:true})).toBeVisible();
   await expect(region.getByRole('link',{name:'Prosegui alla scheda socio · Adesioni'})).toHaveAttribute('href','/gestionale/soci/'+existing.personId+'?tab=adesioni');
   await expect(region.getByRole('link',{name:'Torna alle domande',exact:true})).toHaveAttribute('href','/gestionale/richieste');
   await expect(page.getByRole('heading',{name:'Cronologia',exact:true})).toBeVisible();
   await expect(page.getByRole('heading',{name:'Documenti',exact:true})).toBeVisible();
   assert.deepEqual(await events(existing),[{evento:'presa_in_carico',attore_id:f.accounts.segreteria.user},{evento:'approvata',attore_id:f.accounts.segreteria.user}]);
   assert.deepEqual(await linkedSnapshot(),f.before);
  }finally{await browser.close();}
  console.log('PASS targeted approved detail contextual links, preserved adhesion, chronology, documents and linked data');
 }else{
 const fresh=await fixture('0'),blocked=await fixture('1',{valid:false}),race=await fixture('3'),integration=await fixture('4'),reject=await fixture('5',{state:'in_verifica'}),stale=await fixture('6');
 const initial=await position(existing.personId);
 for(const api of [instructor,member,anon])assert.ok((await rpc(api,args(fresh))).error,'unauthorized direct API');
 assert.ok((await rpc(staff,args(fresh,{p_conferma:false}))).error);
 assert.ok((await rpc(staff,args(blocked))).error);
 assert.equal((await events(blocked)).length,0,'failed approval must not leave a take event');
 assert.equal(await val("select stato::text from public.richieste where id=$1",[blocked.request]),'inviata');
 assert.ok((await rpc(staff,args(stale,{p_modificato:'2000-01-01T00:00:00Z'}))).error);
 const linkArgs=args(existing);const linked=await ok(rpc(staff,linkArgs));
 assert.equal(linked.persona_id,existing.personId);assert.equal(linked.adesione_id,existing.adhesionId);assert.deepEqual(await position(existing.personId),initial);
 assert.deepEqual(await ok(rpc(staff,linkArgs)),linked);
 assert.ok((await rpc(staff,{...linkArgs,p_esito:'respinta',p_persona:null,p_nota:'QA changed payload'})).error);
 assert.deepEqual((await events(existing)).map(x=>x.evento),['presa_in_carico','approvata']);
 assert.ok((await events(existing)).every(x=>x.attore_id===f.accounts.segreteria.user));
 const contenders=await Promise.all([rpc(staff,args(race)),rpc(admin,args(race))]);assert.equal(contenders.filter(x=>!x.error).length,1);
 const winner=contenders.find(x=>!x.error).data;const racePos=await position(winner.persona_id);assert.equal(racePos.adesioni.length,1);assert.equal(racePos.adesioni[0].stato,'da_perfezionare');assert.equal(racePos.tesseramenti,0);assert.equal(racePos.pagamenti,0);assert.equal(racePos.quote,0);
 assert.deepEqual((await events(race)).map(x=>x.evento),['presa_in_carico','approvata']);
 assert.ok((await rpc(staff,args(integration,{p_esito:'integrazione',p_messaggio:'breve',p_conferma:false}))).error);
 const int=await ok(rpc(staff,args(integration,{p_esito:'integrazione',p_messaggio:'Integrare documento QA',p_conferma:false})));assert.equal(int.stato,'integrazione_richiesta');assert.deepEqual((await events(integration)).map(x=>x.evento),['presa_in_carico','integrazione']);
 assert.ok((await rpc(admin,args(reject,{p_esito:'respinta',p_nota:'breve',p_conferma:false}))).error);
 const rejected=await ok(rpc(admin,args(reject,{p_esito:'respinta',p_nota:'Motivazione QA sintetica',p_conferma:false})));assert.equal(rejected.stato,'respinta');assert.deepEqual((await events(reject)).map(x=>x.evento),['respinta']);
 assert.ok((await member.schema('sempl_a_private').from('decisioni_domanda').select('*')).error);
 assert.deepEqual(await linkedSnapshot(),f.before);
 console.log('PASS SEMPL002/003 direct API, atomic rollback, confirmation, stale state, concurrent approvals, idempotency, exact existing adhesion and no incidental payments/cards');
 for(const [engine,viewport,role,tag] of [[chromium,{width:1440,height:1000},'segreteria','8'],[webkit,{width:390,height:844},'segreteria','9'],[webkit,{width:834,height:1112},'amministratore','0']]){
  const x=tag==='8'?fresh:await fixture(tag,{existing:tag==='9'});
  const {browser,page}=await session(engine,viewport,origin,role);
  try{
   await page.goto(origin+detail(x.request));
   const button=page.getByRole('button',{name:x.personId?'Collega anagrafica e approva':'Approva',exact:true});
   await expect(button).toBeDisabled();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'horizontal overflow');
   await page.locator('input[name='+ (x.personId?'collegamento_confermato':'verifiche_confermate')+']').check();
   await expect(button).toBeEnabled();await button.click();
   await page.waitForURL(u=>u.pathname===detail(x.request)&&u.searchParams.get('msg')==='approvata',{timeout:30000});
   await expect(page.getByRole('heading',{name:'Prossimo passaggio'})).toBeVisible();
   const persisted=await val("select jsonb_build_object('stato',stato,'persona',persona_id) from public.richieste where id=$1",[x.request]);
   assert.equal(persisted.stato,'approvata');if(x.personId)assert.equal(persisted.persona,x.personId);
   const p=await position(persisted.persona);assert.equal(p.adesioni.length,1);if(x.adhesionId)assert.equal(p.adesioni[0].id,x.adhesionId);assert.equal(p.adesioni[0].stato,'da_perfezionare');assert.equal(p.tesseramenti,0);assert.equal(p.pagamenti,0);
   await expect(page.getByRole('link',{name:'Prosegui alla scheda socio · Adesioni'})).toHaveAttribute('href','/gestionale/soci/'+persisted.persona+'?tab=adesioni');
   await expect(page.getByRole('region',{name:'Prossimo passaggio'}).getByRole('link',{name:'Torna alle domande',exact:true})).toHaveAttribute('href','/gestionale/richieste');
   await page.getByRole('link',{name:'Prosegui alla scheda socio · Adesioni'}).click();await page.waitForURL(u=>u.pathname==='/gestionale/soci/'+persisted.persona&&u.searchParams.get('tab')==='adesioni');
   await expect(page.getByRole('heading',{name:'Adesione della stagione corrente'})).toBeVisible();
   assert.deepEqual((await events(x)).map(e=>e.evento),['presa_in_carico','approvata']);
  }finally{await browser.close();}
 }
 console.log('PASS SEMPL002/003 direct decision and persisted continuity on desktop, phone and tablet');
 assert.deepEqual(await linkedSnapshot(),f.before);
 }
 if(profile){
  const before=await position(existing.personId);
  const {profileApproved}=await import('./qa-sempl003-chromium-profile.mjs');
  await profileApproved({chromium,expect,session,origin,baseline,path:detail(existing.request),workDir:e.QA_WORK_DIR,assertCandidate:async page=>{
   const region=page.getByRole('region',{name:'Prossimo passaggio'});
   await expect(region.getByText('da perfezionare',{exact:true})).toBeVisible();
   await expect(region.getByRole('link',{name:'Prosegui alla scheda socio · Adesioni'})).toHaveAttribute('href','/gestionale/soci/'+existing.personId+'?tab=adesioni');
   await expect(region.getByRole('link',{name:'Torna alle domande',exact:true})).toHaveAttribute('href','/gestionale/richieste');
  }});
  assert.deepEqual(await position(existing.personId),before);
  assert.deepEqual(await linkedSnapshot(),f.before);
 }else{
 // Focused incremental reads on equivalent review and approved pages.
 // Stable mode uses separate authenticated contexts in the same Chromium process.
 // Preserve the original navigation metric, warmups, sample count and all-block rule.
 const a=await session(chromium,{width:1440,height:1000},baseline,'segreteria');
 let b;
 if(stable){
  assert.ok(e.QA_BROWSER_CPUS&&e.QA_SERVER_CPUS,'CPU partition not configured');
  const status=await readFile('/proc/self/status','utf8');
  const allowed=status.match(/^Cpus_allowed_list:\s*(.+)$/m)?.[1];
  console.log(JSON.stringify({type:'D18_BROWSER_AFFINITY',actual:allowed,expected:e.QA_BROWSER_CPUS}));
  const expand=s=>s.split(',').flatMap(part=>{const [a,b]=part.split('-').map(Number);return Array.from({length:(b??a)-a+1},(_,i)=>a+i);}).sort((a,b)=>a-b);
  assert.deepEqual(expand(allowed),expand(e.QA_BROWSER_CPUS));
  const context=await a.browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();
  b={browser:a.browser,context,page};
  await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(f.accounts.segreteria.email);await page.locator('input[name=password]').fill(f.accounts.segreteria.password);
  await page.getByRole('button',{name:'Accedi',exact:true}).click();
  await page.waitForURL(u=>u.origin===origin&&!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});
 }else b=await session(chromium,{width:1440,height:1000},origin,'segreteria');
 try{
  const pages={base:a.page,candidate:b.page},hosts={base:baseline,candidate:origin};
  const pct=(x,q)=>[...x].sort((a,b)=>a-b)[Math.ceil(x.length*q)-1];
  function summarize(m){const bm=pct(m.base,.5),cm=pct(m.candidate,.5),bp=pct(m.base,.95),cp=pct(m.candidate,.95);const medianDelta=(cm/bm-1)*100,p95Delta=(cp/bp-1)*100;return {n:m.base.length,baselineMedian:bm,candidateMedian:cm,baselineP95:bp,candidateP95:cp,medianDelta,p95Delta,withinD18:medianDelta<=3&&p95Delta<=5};}
  const results=[];
  const navigation={base:[],candidate:[]};
  if(stable){
   // A/A controls use identical baseline code, independently logged in contexts,
   // and the same metric and alternating order as A/B. One prespecified control.
   const controlContext=await a.browser.newContext({viewport:{width:1440,height:1000}}),control=await controlContext.newPage();
   try{
    await control.goto(baseline+'/accedi');await control.locator('input[name=email]').first().fill(f.accounts.segreteria.email);await control.locator('input[name=password]').fill(f.accounts.segreteria.password);
    await control.getByRole('button',{name:'Accedi',exact:true}).click();await control.waitForURL(u=>u.origin===baseline&&!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});
    const controlPages={base:a.page,candidate:control},m={base:[],candidate:[]},path=detail(existing.request);
    for(let i=0;i<46;i++)for(const key of i%2?['candidate','base']:['base','candidate']){
     const p=controlPages[key],start=performance.now(),response=await p.goto(baseline+path,{waitUntil:'domcontentloaded'});
     assert.equal(response?.status(),200);assert.equal(new URL(p.url()).pathname,path);await expect(p.getByRole('heading',{level:1}).first()).toBeVisible();
     const elapsed=performance.now()-start;if(i>=5)m[key].push(elapsed);
    }
    const aa=summarize(m);
    console.log(JSON.stringify({type:'SEMPL003_D18_AA_CONTROL',...aa}));
    // Both arms are identical; use the same tolerances symmetrically as a qualification
    // of measurement repeatability, not a new acceptance criterion for the application.
    const reverse=summarize({base:m.candidate,candidate:m.base});
    console.log(JSON.stringify({type:'SEMPL003_D18_AA_REVERSE',...reverse}));
    assert.ok(aa.withinD18&&reverse.withinD18,'A/A control failed: environment not qualified; no A/B acceptance run');
   }finally{await controlContext.close();}
  }
  for(const [route,path] of (residual?[['approved',detail(existing.request)]]:[['review',detail(bench.request)],['approved',detail(existing.request)]])){
   async function measure(k,record){const page=pages[k],start=performance.now(),response=await page.goto(hosts[k]+path,{waitUntil:'domcontentloaded'});assert.equal(response?.status(),200);assert.equal(new URL(page.url()).pathname,path);await expect(page.getByRole('heading',{level:1}).first()).toBeVisible();const elapsed=performance.now()-start;
    if(diagnostic&&record){const nav=await page.evaluate(()=>{const n=performance.getEntriesByType('navigation')[0];return {ttfb:n.responseStart-n.requestStart,download:n.responseEnd-n.responseStart,dom:n.domContentLoadedEventStart-n.responseEnd,transfer:n.transferSize,resources:performance.getEntriesByType('resource').length};});navigation[k].push({elapsed,...nav});}return elapsed;}
   async function pair(i,m){for(const k of i%2?['candidate','base']:['base','candidate']){const elapsed=await measure(k,Boolean(m));if(m)m[k].push(elapsed);}}
   for(let i=0;i<5;i++)await pair(i,null);
   const pool={base:[],candidate:[]},blocks=[];
   for(let round=0;round<3;round++){const m={base:[],candidate:[]};for(let i=0;i<41;i++)await pair(round*41+i,m);pool.base.push(...m.base);pool.candidate.push(...m.candidate);const row=summarize(m);blocks.push(row);console.log(JSON.stringify({type:'SEMPL002003_D18_BLOCK',route,round:round+1,...row}));}
   const pooled=summarize(pool);console.log(JSON.stringify({type:'SEMPL002003_D18_POOLED',route,...pooled}));results.push({route,blocks,pooled});
  }
  await writeFile(join(e.QA_WORK_DIR,'sempl002003-d18.json'),JSON.stringify(results,null,2));
  assert.deepEqual(await linkedSnapshot(),f.before);
  if(diagnostic){
   // Additional observations are diagnostic only. Never change D18 or select a favorable sample.
   for(const key of ['elapsed','ttfb','download','dom','transfer','resources']){const m={base:navigation.base.map(x=>x[key]),candidate:navigation.candidate.map(x=>x[key])};console.log(JSON.stringify({type:'SEMPL003_NAV_DIAGNOSTIC',metric:key,n:m.base.length,baseMedian:pct(m.base,.5),candidateMedian:pct(m.candidate,.5),baseP95:pct(m.base,.95),candidateP95:pct(m.candidate,.95)}));}
   for(const k of ['base','candidate']){const slow=[...navigation[k]].sort((a,b)=>b.elapsed-a.elapsed).slice(0,7);console.log(JSON.stringify({type:'SEMPL003_NAV_TAIL',version:k,observations:slow}));}
   // Same authenticated staff, exact reads used by the approved detail, isolated loopback only.
   const times={base:[],candidate:[],adhesion:[],events:[],documents:[]};
   const timed=async(key,fn,record)=>{const t=performance.now();const data=await ok(fn());if(record&&key)times[key].push(performance.now()-t);return data;};
   const queries={adhesion:()=>staff.from('adesioni').select('id,stato,stagione_id,stagioni!inner(attiva)').eq('persona_id',existing.personId).eq('stagioni.attiva',true).limit(2),events:()=>staff.from('eventi_pratica').select('id,evento,creato_il,nota_interna',{count:'exact'}).eq('richiesta_id',existing.request).order('creato_il',{ascending:false}).order('id',{ascending:false}).range(0,29),documents:()=>staff.from('documenti').select('id,nome,categoria,caricato_il',{count:'exact'}).eq('utente_id',existing.user).eq('persona_id',existing.personId).order('caricato_il',{ascending:false}).order('id').limit(20)};
   for(let i=0;i<46;i++){for(const key of i%2?['candidate','base']:['base','candidate']){const t=performance.now(),record=i>=5;if(key==='base'){await timed(null,queries.events,false);await timed(null,queries.documents,false);}else{const [membership]=await Promise.all([timed('adhesion',queries.adhesion,record),timed('events',queries.events,record),timed('documents',queries.documents,record)]);assert.equal(membership.length,1);assert.equal(membership[0].id,existing.adhesionId);}if(record)times[key].push(performance.now()-t);}}
   for(const [key,values] of Object.entries(times))console.log(JSON.stringify({type:'SEMPL003_QUERY_DIAGNOSTIC',operation:key,n:values.length,median:pct(values,.5),p95:pct(values,.95),max:Math.max(...values)}));
   await writeFile(join(e.QA_WORK_DIR,'sempl003-latency-diagnostic.json'),JSON.stringify({navigation,times,results},null,2));
   assert.deepEqual(await linkedSnapshot(),f.before);
   console.log('DIAGNOSTIC ONLY: no new D18 certification; previous all-block failure retained');
   // Explicitly prevent this diagnostic run from being mistaken for a release gate.
   assert.fail('Diagnostic completed; analyze measured timing components before any correction or gate decision');
  }
  assert.ok(results.every(x=>x.pooled.withinD18&&x.blocks.every(b=>b.withinD18)),'SEMPL002/003 D18 tolerance exceeded; no sample discarded');
  console.log('PASS SEMPL002/003 focused D18');
 }finally{await a.browser.close();if(b.browser!==a.browser)await b.browser.close();}
 }
}finally{await db.end();}
