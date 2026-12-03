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
 assert.equal(e.SESTO_EMAIL_MODE,'simulate');
 assert.equal(e.EMAIL_AUTOMATIC_NOTIFICATIONS,'false');
 assert.equal(process.arch,'arm64','Alternative runner must be native ARM64');
 if(mode==='prepare'){
  // Create the prior-season membership before applying the new activation guard,
  // as a real synthetic historical record, not by weakening the guard.
  const historical=await person('D18 storico');
  const previous=await val("insert into public.stagioni(nome,dal,al,attiva) values($1,current_date-400,current_date-31,false) returning id",['D18 QA precedente '+randomUUID()]);
  await adhesion(historical,previous,'attiva');
  await writeFile(join(e.QA_WORK_DIR,'d18-final-history.json'),JSON.stringify({historical}),{mode:0o600});
 }else if(mode==='measure'){
  assert.ok(e.QA_BROWSER_CPUS&&e.QA_SERVER_CPUS,'CPU partition not configured');
  const status=await readFile('/proc/self/status','utf8');
  const allowed=status.match(/^Cpus_allowed_list:\s*(.+)$/m)?.[1];
  const expand=s=>s.split(',').flatMap(part=>{const [a,b]=part.split('-').map(Number);return Array.from({length:(b??a)-a+1},(_,i)=>a+i);}).sort((a,b)=>a-b);
  assert.deepEqual(expand(allowed),expand(e.QA_BROWSER_CPUS));
  const {historical}=JSON.parse(await readFile(join(e.QA_WORK_DIR,'d18-final-history.json'),'utf8'));
  const staff=await login(f.accounts.segreteria);
  const existing=await fixture('2',{existing:true}),review=await fixture('7',{state:'in_verifica'});
  const approved=await ok(rpc(staff,args(existing)));
  assert.equal(approved.persona_id,existing.personId);assert.equal(approved.adesione_id,existing.adhesionId);
  const a=await session(chromium,{width:1440,height:1000},baseline,'segreteria');
  const contexts=[];
  const results=[];
  const artifact=join(e.RUNNER_TEMP,'d18-arm64-metrics.json');
  const pct=(x,q)=>[...x].sort((a,b)=>a-b)[Math.ceil(x.length*q)-1];
  function summarize(m){const bm=pct(m.base,.5),cm=pct(m.candidate,.5),bp=pct(m.base,.95),cp=pct(m.candidate,.95);const medianDelta=(cm/bm-1)*100,p95Delta=(cp/bp-1)*100;return {n:m.base.length,baselineMedian:bm,candidateMedian:cm,baselineP95:bp,candidateP95:cp,medianDelta,p95Delta,withinD18:medianDelta<=3&&p95Delta<=5};}
  const record={candidate:e.GITHUB_SHA??'local-correction',comparator:'6754b9a794c18cfcff6f401f1879fa192d3fbc3c',arch:process.arch,aa:null,results};
  const save=()=>writeFile(artifact,JSON.stringify(record,null,2),{mode:0o600});
  async function contextPage(host){
   const ctx=await a.browser.newContext({viewport:{width:1440,height:1000}});contexts.push(ctx);
   const p=await ctx.newPage();await p.goto(host+'/accedi');await p.locator('input[name=email]').first().fill(f.accounts.segreteria.email);await p.locator('input[name=password]').fill(f.accounts.segreteria.password);
   await p.getByRole('button',{name:'Accedi',exact:true}).click();
   await p.waitForURL(u=>u.origin===host&&!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});
   return p;
  }
  async function measure(page,host,path){
   const start=performance.now(),response=await page.goto(host+path,{waitUntil:'domcontentloaded'});
   assert.equal(response?.status(),200);
   assert.equal(new URL(page.url()).pathname,new URL(host+path).pathname);
   await expect(page.getByRole('heading',{level:1}).first()).toBeVisible();
   return performance.now()-start;
  }
  async function pair(i,m,pages,hosts,path){for(const k of i%2?['candidate','base']:['base','candidate']){const elapsed=await measure(pages[k],hosts[k],path);if(m)m[k].push(elapsed);}}
  try{
   // The original, prespecified A/A procedure, now on the actual live
   // production comparator. Both arms are identical, same host/browser,
   // independent authenticated contexts. No acceptance measurements on fail.
   const control=await contextPage(baseline),controlPages={base:a.page,candidate:control},controlHosts={base:baseline,candidate:baseline},m={base:[],candidate:[]},approvedPath=detail(existing.request);
   for(let i=0;i<46;i++)await pair(i,i>=5?m:null,controlPages,controlHosts,approvedPath);
   const aa=summarize(m),reverse=summarize({base:m.candidate,candidate:m.base});
   record.aa={forward:aa,reverse,raw:m};await save();
   console.log(JSON.stringify({type:'D18_ARM64_AA_FORWARD',...aa}));console.log(JSON.stringify({type:'D18_ARM64_AA_REVERSE',...reverse}));
   assert.ok(aa.withinD18&&reverse.withinD18,'A/A not qualified: NO A/B acceptance measurements');
   await control.context().close();
   console.log('PASS alternative ARM64 A/A qualification for this exact disposable VM only');
   // Same VM, same expanded schema, same comparator throughout, no warm
   // samples counted, no sample removal and no selection of favorable routes.
   const b=await contextPage(origin),pages={base:a.page,candidate:b},hosts={base:baseline,candidate:origin};
   const p=f.people.browser;
   const routes=[
    ['SEMPL002_review',detail(review.request)],
    ['SEMPL004_member','/gestionale/soci/'+f.accounts.socio.person],
    ['SEMPL006_renewal','/gestionale/soci/'+historical+'?tab=adesioni'],
    ['SEMPL008_adhesion_edit','/gestionale/moduli/adesioni?edit='+f.rows.browser+'&persona='+p]
   ];
   // Functional delta: same frozen UI fields/links and fail-closed scoped editor, no old suite rerun.
   await b.goto(origin+detail(review.request));
   await expect(b.getByRole('heading',{name:'Cronologia',exact:true})).toBeVisible();
   await expect(b.getByRole('heading',{name:'Documenti',exact:true})).toBeVisible();
   await b.goto(origin+'/gestionale/soci/'+f.accounts.socio.person);
   await expect(b.getByRole('heading',{name:'Da gestire per questo socio',exact:true})).toBeVisible();
   await b.goto(origin+'/gestionale/soci/'+historical+'?tab=adesioni');
   await expect(b.getByText('Rinnova adesione',{exact:true}).first()).toBeVisible();
   await b.goto(origin+routes[3][1]);
   const snapshot=JSON.parse(await b.locator('input[name=adesione_attesa]').first().inputValue());
   assert.equal(snapshot.id,f.rows.browser);assert.equal(snapshot.persona_id,p);assert.ok(Number.isSafeInteger(snapshot.revisione_sempl)&&snapshot.revisione_sempl>0);
   const authoritative=await val("select jsonb_build_object('id',id,'persona_id',persona_id,'stagione_id',stagione_id,'stato',stato,'verbale_cda_id',verbale_cda_id,'note',note,'data_approvazione',data_approvazione,'revisione_sempl',revisione_sempl) from public.adesioni where id=$1",[f.rows.browser]);
   assert.deepEqual(snapshot,authoritative);
   await b.goto(origin+'/gestionale/moduli/adesioni?edit='+f.rows.browser+'&persona='+historical);
   assert.equal(await b.locator('input[name=adesione_attesa]').count(),0);
   console.log('PASS affected browser delta: review, worklist, renewal, exact authoritative snapshot and mismatched scope denied');
   for(const [route,path] of routes){
    for(let i=0;i<5;i++)await pair(i,null,pages,hosts,path);
    const pool={base:[],candidate:[]},blocks=[];
    for(let round=0;round<3;round++){
     const m={base:[],candidate:[]};for(let i=0;i<41;i++)await pair(round*41+i,m,pages,hosts,path);
     const row=summarize(m);blocks.push(row);pool.base.push(...m.base);pool.candidate.push(...m.candidate);
     console.log(JSON.stringify({type:'D18_ARM64_BLOCK',route,round:round+1,...row}));
    }
    const pooled=summarize(pool);console.log(JSON.stringify({type:'D18_ARM64_POOLED',route,...pooled}));
    results.push({route,blocks,pooled,raw:pool});await save();
   }
   assert.ok(results.every(x=>x.pooled.withinD18&&x.blocks.every(b=>b.withinD18)),'D18 final navigation tolerances exceeded; no sample discarded');
   console.log('PASS four residual navigation routes on qualified ARM64 VM; linked positive paths affected by shared code require their own targeted confirmation before integrated certification');
  }finally{await a.browser.close();}
 }else throw Error('Explicit prepare or measure mode required');
}finally{await db.end();}
