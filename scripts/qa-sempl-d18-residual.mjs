// D18 residual only: same application and schema, synthetic scoped queue, no repeated functional audit.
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

// Three predeclared blocks, 41 paired observations per block, five warmup pairs.
// No adaptive sample deletion, no tolerance change, no selection of best blocks.
const candidate='http://127.0.0.1:3314',baseline='http://127.0.0.1:3315';
const quantile=(x,q)=>[...x].sort((a,b)=>a-b)[Math.ceil(q*x.length)-1];
const median=x=>[...x].sort((a,b)=>a-b)[Math.floor(x.length/2)];
function summarize(m){
 const row={n:m.base.length,baselineMedian:median(m.base),candidateMedian:median(m.candidate),baselineP95:quantile(m.base,.95),candidateP95:quantile(m.candidate,.95)};
 row.medianDelta=(row.candidateMedian/row.baselineMedian-1)*100;
 row.p95Delta=(row.candidateP95/row.baselineP95-1)*100;
 row.withinD18=row.medianDelta<=3&&row.p95Delta<=5;
 return row;
}
try{
 assert.equal(mode,'queue');
 assert.deepEqual(await linkedSnapshot(),f.before);
 // Same route and state as route 3 of 46715190799: one pending adhesion
 // associated with a CdA minute in approval. Both versions use this exact row.
 const p=await person('board'),id=await adhesion(p,f.season);
 const boardId=await val("insert into public.cda_verbali(data_consiglio,oggetto,tipo,stato,percorso_docx,creato_da) values(current_date,'QA sintetica','Approvazione Adesioni Soci','in_approvazione',$1,$2) returning id",['qa/'+randomUUID()+'.docx',f.accounts.amministratore.user]);
 await db.query("insert into public.cda_adesioni(verbale_id,adesione_id) values($1,$2)",[boardId,id]);
 const before=await readRow(id);
 const path='/gestionale/adesioni-da-gestire?tipo=adesioni&persona='+p;
 const {chromium,expect}=await import('@playwright/test');
 const browser=await chromium.launch();
 const contexts=[];
 try{
  async function session(origin){
   const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);
   const page=await context.newPage();
   await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(f.accounts.segreteria.email);await page.locator('input[name=password]').fill(f.accounts.segreteria.password);
   await page.getByRole('button',{name:'Accedi',exact:true}).click();
   await page.waitForURL(u=>u.origin===origin&&!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});
   return page;
  }
  const pages={base:await session(baseline),candidate:await session(candidate)};
  const origins={base:baseline,candidate};
  async function measure(k){
   const page=pages[k],origin=origins[k],start=performance.now();
   const response=await page.goto(origin+path,{waitUntil:'domcontentloaded'});
   assert.equal(response?.status(),200);
   assert.equal(new URL(page.url()).pathname,path.split('?')[0]);
   await expect(page.getByRole('heading',{level:1}).first()).toBeVisible();
   const ms=performance.now()-start;
   // Validate rendered content outside the timed interval: no error page or absent fixture.
   await expect(page.getByRole('heading',{name:/Adesioni da perfezionare/})).toBeVisible();
   await expect(page.locator('a[href="/gestionale/soci/'+p+'"]').first()).toBeVisible();
   await expect(page.getByText('Elenco non verificabile. Riprova.',{exact:true})).toHaveCount(0);
   if(k==='candidate')await expect(page.getByText('Attiva adesione',{exact:true})).toHaveCount(0);
   return ms;
  }
  async function pair(i,m){for(const k of i%2?['candidate','base']:['base','candidate']){const ms=await measure(k);if(m)m[k].push(ms);}}
  for(let i=0;i<5;i++)await pair(i,null);
  const blocks=[],pool={base:[],candidate:[]};
  for(let round=0;round<3;round++){
   const m={base:[],candidate:[]};
   for(let i=0;i<41;i++)await pair(round*41+i,m);
   const result={round:round+1,...summarize(m)};
   blocks.push(result);pool.base.push(...m.base);pool.candidate.push(...m.candidate);
   console.log(JSON.stringify({type:'D18_BLOCK',...result}));
  }
  const pooled=summarize(pool);
  console.log(JSON.stringify({type:'D18_POOLED',...pooled}));
  await writeFile(join(e.QA_WORK_DIR,'d18-queue-residual.json'),JSON.stringify({route:'queue/pending-board',blocks,pooled,raw:pool},null,2));
  // Targeted equivalence: only the unused card payload is removed from pending-membership reads.
  const staff=await login(f.accounts.segreteria);
  const fields='id,persona_id,stagione_id,stato,revisione_sempl,verbale_cda_id,cda_adesioni(verbale_id),persone!inner(nome,cognome),stagioni!inner(id,nome,attiva,dal,al)';
  const cards='tesseramenti(id,stato,emessa_il,scade_il,numero_tessera,numero_obbligatorio_snapshot)';
  const oldRows=await ok(staff.from('adesioni').select(fields+','+cards).eq('stato','da_perfezionare').order('id'));
  const newRows=await ok(staff.from('adesioni').select(fields).eq('stato','da_perfezionare').order('id'));
  assert.ok(oldRows.length>1);assert.deepEqual(newRows,oldRows.map(({tesseramenti,...row})=>row));
  console.log(JSON.stringify({type:'D18_QUERY_PAYLOAD',rows:newRows.length,oldBytes:Buffer.byteLength(JSON.stringify(oldRows)),newBytes:Buffer.byteLength(JSON.stringify(newRows))}));
  // Keep the guided activation available for a pending adhesion without a CdA link.
  const page=pages.candidate;
  await page.goto(candidate+'/gestionale/adesioni-da-gestire?tipo=adesioni&persona='+f.people.fresh);
  await expect(page.getByText('Attiva adesione',{exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'Gestisci adesione',exact:true})).toBeVisible();
  await page.goto(candidate+'/gestionale/adesioni-da-gestire?tipo=tesseramenti&persona='+f.people.fresh);
  await expect(page.getByRole('link',{name:'Registra tesseramento',exact:true})).toBeVisible();
  await expect(page.getByText('Elenco non verificabile. Riprova.',{exact:true})).toHaveCount(0);
  assert.deepEqual(await readRow(id),before);
  assert.deepEqual(await linkedSnapshot(),f.before);
  console.log('PASS targeted queue equivalence, CdA restriction, guided action and card queue unchanged');
  assert.ok(pooled.withinD18&&blocks.every(b=>b.withinD18),'D18 queue repeat failed or inconsistent: retain gate closed; no sample discarded');
  console.log('PASS D18 queue focused replication: all three blocks and pooled sample within unchanged D18 limits');
 }finally{for(const context of contexts)await context.close();await browser.close();}
}finally{await db.end();}
