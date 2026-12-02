// SEMPL004 contextual worklist; synthetic local environment only.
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


const origin='http://127.0.0.1:3314',baseline='http://127.0.0.1:3315',detail=p=>'/gestionale/soci/'+p;
const {chromium,webkit,expect}=await import('@playwright/test');
async function session(engine,viewport,host,role){
 const browser=await engine.launch(),context=await browser.newContext({viewport}),page=await context.newPage();
 try{
  await page.goto(host+'/accedi');await page.locator('input[name=email]').first().fill(f.accounts[role].email);await page.locator('input[name=password]').fill(f.accounts[role].password);
  await page.getByRole('button',{name:'Accedi',exact:true}).click();
  await page.waitForURL(u=>u.origin===host&&!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});
  return {browser,context,page};
 }catch(e){await browser.close();throw e;}
}
const section=(page,key)=>page.getByTestId('member-work-'+key);
async function checkWorklist(page,p){
 await page.goto(origin+detail(p));
 await expect(page.getByRole('heading',{name:'Da gestire per questo socio'})).toBeVisible();
 for(const key of ['membership','card','quota','course-payment','certificate'])await expect(section(page,key)).toBeVisible();
 await expect(page.getByRole('heading',{name:'Didattica e frequenza'})).toBeVisible();
 await expect(page.getByText('Nessuna iscrizione o frequenza è autorizzata da questa panoramica.',{exact:false})).toBeVisible();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'horizontal overflow');
}
try{
 assert.ok(mode===undefined||mode==='d18-residual','unsupported mode');
 assert.deepEqual(await linkedSnapshot(),f.before);
 const staff=await login(f.accounts.segreteria);
 const linked=f.accounts.socio.person,p=f.people.fresh,empty=f.people.unused;
 if(mode==='d18-residual'){
  // Recreate the same post-functional-test fixture state, without rerunning browser checks.
  await ok(staff.rpc('transizione_adesione_sempl',{p_tipo:'attiva',p_persona:p,p_stagione:f.season,p_id:f.rows.fresh,p_revisione:1,p_conferma:true,p_richiesta:randomUUID()}));
  console.log('D18 residual: functional evidence acquired from 46842363197; fixture preparation only');
 }else{
 // Fixture state only; no new membership, financial or medical rule introduced.
 for(const [engine,viewport,role] of [[chromium,{width:1440,height:1000},'segreteria'],[webkit,{width:390,height:844},'segreteria'],[webkit,{width:834,height:1112},'amministratore']]){
  const {browser,page}=await session(engine,viewport,origin,role);
  try{
   await checkWorklist(page,linked);
   await expect(section(page,'membership')).toContainText('Attiva');
   await expect(section(page,'card')).toContainText(/Valida|In scadenza/);
   await expect(section(page,'quota')).toContainText(/80,00/);
   const pay=section(page,'quota').getByRole('link',{name:'Incassa quota associativa'});
   const dest=new URL(await pay.getAttribute('href'),origin);
   assert.equal(dest.pathname,'/gestionale/incassi');assert.equal(dest.searchParams.get('persona'),linked);assert.equal(dest.searchParams.get('stagione'),f.season);assert.equal(dest.searchParams.get('stato'),'residuo');
   await expect(section(page,'certificate')).toContainText('Nessun certificato registrato');
   const cert=section(page,'certificate').getByRole('link',{name:'Carica certificato'});
   assert.equal(new URL(await cert.getAttribute('href'),origin).searchParams.get('persona'),linked);
   await checkWorklist(page,p);
   await expect(section(page,'membership')).toContainText('Da perfezionare');
   await expect(section(page,'membership').getByRole('link',{name:'Attiva adesione'})).toHaveAttribute('href',detail(p)+'?tab=adesioni');
   const reg=section(page,'card').getByRole('link',{name:'Registra tesseramento'});
   const url=new URL(await reg.getAttribute('href'),origin);
   assert.equal(url.searchParams.get('persona'),p);assert.equal(url.searchParams.get('adesione'),f.rows.fresh);assert.equal(url.searchParams.get('nuovo'),'1');
   await checkWorklist(page,empty);
   await expect(section(page,'membership')).toContainText('Non registrata');
   await expect(section(page,'quota')).toContainText('Non equivale a quota pagata.');
   await expect(section(page,'card')).toContainText('Stagione o adesione da verificare');
  }finally{await browser.close();}
 }
 const desktop=await session(chromium,{width:1440,height:1000},origin,'segreteria');
 try{
  const {page}=desktop;
  await checkWorklist(page,p);
  await section(page,'card').getByRole('link',{name:'Registra tesseramento'}).click();
  await page.waitForURL(u=>u.pathname==='/gestionale/moduli/tesseramenti'&&u.searchParams.get('persona')===p&&u.searchParams.get('adesione')===f.rows.fresh);
  await expect(page.getByRole('link',{name:'Torna alla scheda socio'})).toHaveAttribute('href',detail(p)+'?tab=tesseramenti');
  await page.goto(origin+detail(linked));await section(page,'quota').getByRole('link',{name:'Incassa quota associativa'}).click();
  await page.waitForURL(u=>u.pathname==='/gestionale/incassi'&&u.searchParams.get('persona')===linked&&u.searchParams.get('stagione')===f.season);
  await expect(page.getByRole('button',{name:'Registra versamento',exact:true}).first()).toBeVisible();
  await page.goto(origin+detail(p));await section(page,'membership').getByRole('link',{name:'Attiva adesione'}).click();
  await expect(page.getByRole('heading',{name:'Adesione della stagione corrente'})).toBeVisible();
  await ok(staff.rpc('transizione_adesione_sempl',{p_tipo:'attiva',p_persona:p,p_stagione:f.season,p_id:f.rows.fresh,p_revisione:1,p_conferma:true,p_richiesta:randomUUID()}));
  await checkWorklist(page,p);
  await expect(section(page,'membership')).toContainText('Attiva');
  await expect(section(page,'membership').getByRole('link',{name:'Attiva adesione'})).toHaveCount(0);
  // Existing general archives remain reachable, without forced person filter.
  for(const key of ['adesioni','tesseramenti','certificati']){
   const response=await page.goto(origin+'/gestionale/moduli/'+key);assert.equal(response?.status(),200);
   assert.equal(new URL(page.url()).pathname,'/gestionale/moduli/'+key);
   await expect(page.getByRole('heading',{level:1}).first()).toBeVisible();
  }
  await db.query("update public.stagioni set attiva=false where id=$1",[f.season]);
  try{await checkWorklist(page,p);await expect(section(page,'membership')).toContainText('Nessuna stagione attiva');await expect(section(page,'quota')).toContainText('Stagione non disponibile');}
  finally{await db.query("update public.stagioni set attiva=true where id=$1",[f.season]);}
 }finally{await desktop.browser.close();}
 // Instructor and member must not see the staff route or financial/medical UI.
 for(const role of ['istruttore','socio']){
  const {browser,page}=await session(chromium,{width:1440,height:1000},origin,role);
  try{await page.goto(origin+detail(linked));await expect(page.getByRole('heading',{name:'Da gestire per questo socio'})).toHaveCount(0);assert.notEqual(new URL(page.url()).pathname,detail(linked));await expect(page.getByTestId('member-work-quota')).toHaveCount(0);await expect(page.getByTestId('member-work-certificate')).toHaveCount(0);}
  finally{await browser.close();}
 }
 console.log('PASS SEMPL004 staff/admin desktop and WebKit mobile, dynamic states, scoped links, archives, no active season and role boundary');
 }
 assert.deepEqual(await linkedSnapshot(),f.before);
 // Focused incremental benchmark against last certified candidate, same fixture/schema.
 // Original production-base comparison is reserved for final package D18.
 const a=await session(chromium,{width:1440,height:1000},baseline,'segreteria'),b=await session(chromium,{width:1440,height:1000},origin,'segreteria');
 try{
  const path=detail(linked),pages={base:a.page,candidate:b.page},hosts={base:baseline,candidate:origin};
  const pct=(x,q)=>[...x].sort((a,b)=>a-b)[Math.ceil(x.length*q)-1];
  async function measure(k){const page=pages[k],start=performance.now(),response=await page.goto(hosts[k]+path,{waitUntil:'domcontentloaded'});assert.equal(response?.status(),200);assert.equal(new URL(page.url()).pathname,path);await expect(page.getByRole('heading',{level:1}).first()).toBeVisible();const elapsed=performance.now()-start;await expect(page.getByRole('heading',{name:'Panoramica socio'})).toBeVisible();return elapsed;}
  async function pair(i,m){for(const k of i%2?['candidate','base']:['base','candidate']){const elapsed=await measure(k);if(m)m[k].push(elapsed);}}
  const pool={base:[],candidate:[]},blocks=[];
  function summarize(m){const bm=pct(m.base,.5),cm=pct(m.candidate,.5),bp=pct(m.base,.95),cp=pct(m.candidate,.95);const medianDelta=(cm/bm-1)*100,p95Delta=(cp/bp-1)*100;return {n:m.base.length,baselineMedian:bm,candidateMedian:cm,baselineP95:bp,candidateP95:cp,medianDelta,p95Delta,withinD18:medianDelta<=3&&p95Delta<=5};}
  for(let i=0;i<5;i++)await pair(i,null);
  for(let round=0;round<3;round++){const m={base:[],candidate:[]};for(let i=0;i<41;i++)await pair(round*41+i,m);pool.base.push(...m.base);pool.candidate.push(...m.candidate);const row=summarize(m);blocks.push(row);console.log(JSON.stringify({type:'SEMPL004_D18_BLOCK',round:round+1,...row}));}
  const pooled=summarize(pool);console.log(JSON.stringify({type:'SEMPL004_D18_POOLED',...pooled}));
  await writeFile(join(e.QA_WORK_DIR,'sempl004-d18.json'),JSON.stringify({blocks,pooled,raw:pool},null,2));
  assert.deepEqual(await linkedSnapshot(),f.before);
  assert.ok(pooled.withinD18&&blocks.every(b=>b.withinD18),'SEMPL004 D18 incremental tolerance exceeded; no sample discarded');
  console.log('PASS SEMPL004 incremental D18 all blocks and pooled');
 }finally{await a.browser.close();await b.browser.close();}
}finally{await db.end();}
