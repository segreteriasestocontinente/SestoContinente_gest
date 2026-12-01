// Focused SEMPL005/006 and residual SEMPL008 compatibility. Disposable Supabase only.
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
try{
 if(mode==='verify'){
  const staff=await login(f.accounts.segreteria),admin=await login(f.accounts.amministratore),member=await login(f.accounts.socio),teacher=await login(f.accounts.istruttore),anon=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  assert.deepEqual(await linkedSnapshot(),f.before);
  const oldSeason=await val("insert into public.stagioni(nome,dal,al,attiva) values($1,current_date-400,current_date-31,false) returning id",['QA SEMPL storico '+randomUUID()]);
  const people={},rows={};
  for(const key of ['new','renew','ceased','suspended','board','approved','race','browserRenew','browserReactivate','noSeason','fallback'])people[key]=await person(key);
  rows.renew=await adhesion(people.renew,oldSeason,'attiva');
  await db.query("insert into public.quote_associative(persona_id,stagione_id,importo_dovuto) values($1,$2,30)",[people.renew,oldSeason]);
  await db.query("insert into public.brevetti_allievi(persona_id,titolo,origine,ente,stato_verifica) values($1,'QA brevetto storico','esterno','QA ente','in_attesa')",[people.renew]);
  rows.ceased=await adhesion(people.ceased,oldSeason,'cessata');
  rows.suspended=await adhesion(people.suspended,f.season,'sospesa');
  rows.board=await adhesion(people.board,f.season);
  rows.browserRenew=await adhesion(people.browserRenew,oldSeason,'attiva');
  rows.browserReactivate=await adhesion(people.browserReactivate,f.season,'sospesa');
  rows.fallback=await adhesion(people.fallback,f.season);
  const boardId=await val("insert into public.cda_verbali(data_consiglio,oggetto,tipo,stato,percorso_docx,creato_da) values(current_date,'QA sintetica','Approvazione Adesioni Soci','in_approvazione',$1,$2) returning id",['qa/'+randomUUID()+'.docx',f.accounts.amministratore.user]);
  await db.query("insert into public.cda_adesioni(verbale_id,adesione_id) values($1,$2)",[boardId,rows.board]);
  const approvedId=await val("insert into public.cda_verbali(data_consiglio,oggetto,tipo,stato,percorso_docx,percorso_pdf,creato_da,approvato_il) values(current_date,'QA sintetica','Approvazione Adesioni Soci','approvato',$1,$2,$3,now()) returning id",['qa/'+randomUUID()+'.docx','qa/'+randomUUID()+'.pdf',f.accounts.amministratore.user]);
  rows.approved=await adhesion(people.approved,f.season,'da_perfezionare',approvedId);
  const rpc=(api,kind,person,season,id=null,rev=null,request=randomUUID(),confirm=true)=>api.rpc('transizione_adesione_sempl',{p_tipo:kind,p_persona:person,p_stagione:season,p_id:id,p_revisione:rev,p_richiesta:request,p_conferma:confirm});
  const fresh=f.rows.fresh,beforeFresh=await readRow(fresh),req=randomUUID();
  assert.equal((await rpc(member,'attiva',f.people.fresh,f.season,fresh,1)).error?.code,'42501');
  assert.equal((await rpc(teacher,'attiva',f.people.fresh,f.season,fresh,1)).error?.code,'42501');
  assert.ok((await rpc(anon,'attiva',f.people.fresh,f.season,fresh,1)).error);
  assert.equal((await rpc(staff,'attiva',f.people.fresh,f.season,fresh,1,randomUUID(),false)).error?.code,'P3910');
  assert.deepEqual(await readRow(fresh),beforeFresh);
  assert.equal((await rpc(staff,'attiva',people.board,f.season,rows.board,1)).error?.code,'P3913');
  assert.equal((await readRow(rows.board)).stato,'da_perfezionare');
  const done=await ok(rpc(staff,'attiva',f.people.fresh,f.season,fresh,1,req));
  assert.equal(done.id,fresh);assert.equal(done.stato,'attiva');assert.equal(done.revisione_sempl,2);
  assert.equal((await ok(rpc(staff,'attiva',f.people.fresh,f.season,fresh,1,req))).ripetizione,true);
  assert.equal((await rpc(staff,'attiva',people.board,f.season,rows.board,1,req)).error?.code,'P3911');
  assert.equal((await rpc(staff,'attiva',f.people.fresh,f.season,fresh,1)).error?.code,'P3912');
  const audit=await val("select to_jsonb(t)-'dati_attesi' from sempl_a_private.transizioni_adesione t where operatore_id=$1 and richiesta_id=$2",[f.accounts.segreteria.user,req]);
  assert.equal(audit.stato_prima,'da_perfezionare');assert.equal(audit.stato_dopo,'attiva');assert.equal(audit.adesione_id,fresh);assert.ok(audit.registrata_il);
  const ap=await readRow(rows.approved);await ok(rpc(admin,'attiva',people.approved,f.season,rows.approved,1));
  assert.equal((await readRow(rows.approved)).verbale_cda_id,approvedId);assert.equal((await readRow(rows.approved)).data_approvazione,ap.data_approvazione);
  await ok(rpc(staff,'riattiva',people.suspended,f.season,rows.suspended,1));
  assert.equal((await readRow(rows.suspended)).stato,'attiva');
  console.log('PASS SEMPL005 authorization, explicit confirmation, existing approved minutes preservation, pending CdA rejection, receipt and audit');
  const history=await readRow(rows.renew),other=await unrelated(people.renew);
  assert.equal((await rpc(staff,'nuova_ammissione',people.renew,f.season)).error?.code,'P3912');
  const renewed=await ok(rpc(staff,'rinnovo',people.renew,f.season));
  assert.equal(renewed.stato,'da_perfezionare');assert.notEqual(renewed.id,history.id);
  assert.deepEqual(await readRow(rows.renew),history);assert.deepEqual(await unrelated(people.renew),other);
  assert.equal((await rpc(staff,'rinnovo',people.renew,f.season)).error?.code,'23505');
  assert.equal((await rpc(staff,'rinnovo',people.ceased,f.season)).error?.code,'P3912');
  assert.equal((await ok(rpc(staff,'nuova_ammissione',people.ceased,f.season))).stato,'da_perfezionare');
  assert.equal((await ok(rpc(staff,'nuova_ammissione',people.new,f.season))).stato,'da_perfezionare');
  const races=await Promise.all([rpc(staff,'nuova_ammissione',people.race,f.season),rpc(admin,'nuova_ammissione',people.race,f.season)]);
  assert.equal(races.filter(r=>!r.error).length,1);assert.ok(races.filter(r=>r.error).every(r=>['23505','55P03','40001','40P01'].includes(r.error.code)));
  assert.equal(await val("select count(*)::int from public.adesioni where persona_id=$1 and stagione_id=$2",[people.race,f.season]),1);
  await db.query("update public.stagioni set attiva=false where id=$1",[f.season]);
  try{assert.equal((await rpc(staff,'nuova_ammissione',people.noSeason,f.season)).error?.code,'P3914');}finally{await db.query("update public.stagioni set attiva=true where id=$1",[f.season]);}
  assert.deepEqual(await linkedSnapshot(),f.before);
  assert.equal(await val("select has_table_privilege('authenticated','sempl_a_private.transizioni_adesione','INSERT')"),false);
  assert.equal(await val("select has_table_privilege('authenticated','sempl_a_private.transizioni_adesione','SELECT')"),false);
  await writeFile(file,JSON.stringify({people,rows,oldSeason,boardId,approvedId}),{mode:0o600});
  console.log('PASS SEMPL006 renewal, re-entry classification, no active season, duplicate race and all independent requirements unchanged');
 }else if(mode==='browser'||mode==='fallback'||mode==='benchmark'){
  const {people,rows}=JSON.parse(await readFile(file,'utf8')),{chromium,webkit,expect}=await import('@playwright/test');
  async function session(engine,viewport,origin,role='segreteria'){
   const browser=await engine.launch(),context=await browser.newContext({viewport}),page=await context.newPage();
   await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(f.accounts[role].email);await page.locator('input[name=password]').fill(f.accounts[role].password);
   await page.getByRole('button',{name:'Accedi',exact:true}).click();
   await page.waitForURL(u=>u.origin===origin&&!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});return {browser,context,page};
  }
  const candidate='http://127.0.0.1:3314',baseline='http://127.0.0.1:3315',detail=person=>'/gestionale/soci/'+person+'?tab=adesioni';
  if(mode==='browser'){
   for(const [engine,viewport,person,route,summary,button] of [
    [chromium,{width:1440,height:1000},f.people.browser,'/gestionale/adesioni-da-gestire?tipo=adesioni&persona='+f.people.browser,'Attiva adesione','Conferma attivazione'],
    [webkit,{width:390,height:844},people.browserRenew,detail(people.browserRenew),'Rinnova adesione','Registra adesione da perfezionare'],
    [webkit,{width:834,height:1112},people.browserReactivate,detail(people.browserReactivate),'Riattiva adesione','Conferma attivazione']
   ]){
    const {browser,page}=await session(engine,viewport,candidate);try{
     await page.goto(candidate+route);
     const shortcut=page.locator('details').filter({has:page.locator('summary').filter({hasText:new RegExp('^'+summary+'$')})}).first();
     await expect(shortcut.locator('summary')).toBeVisible();await shortcut.locator('summary').click();
     const form=shortcut.locator('form');await expect(form.locator('input[name=conferma_adesione]')).not.toBeChecked();
     assert.equal(await form.locator('textarea').count(),0);
     await form.locator('input[name=conferma_adesione]').check();await form.getByRole('button',{name:button,exact:true}).click();
     await page.waitForURL(u=>u.pathname==='/gestionale/soci/'+person&&u.searchParams.get('msg')?.startsWith('adesione_'),{timeout:30000});
     const state=await val("select stato::text from public.adesioni where persona_id=$1 and stagione_id=$2",[person,f.season]);
     assert.equal(state,summary==='Rinnova adesione'?'da_perfezionare':'attiva');
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
    }finally{await browser.close();}
   }
   const {browser,page}=await session(chromium,{width:1440,height:1000},candidate);try{
    await db.query("update public.stagioni set attiva=false where id=$1",[f.season]);
    await page.goto(candidate+detail(people.noSeason));await expect(page.getByText('Nessuna stagione attiva. Il rinnovo guidato non è disponibile.',{exact:true})).toBeVisible();
   }finally{await db.query("update public.stagioni set attiva=true where id=$1",[f.season]);await browser.close();}
   console.log('PASS SEMPL005/006 actual browser actions, desktop, WebKit phone and tablet, no-active-season alert');
  }else if(mode==='fallback'){
   const {browser,page}=await session(chromium,{width:1440,height:1000},baseline);try{
    const before=await readRow(rows.fallback);
    await page.goto(baseline+'/gestionale/moduli/adesioni?edit='+rows.fallback+'&persona='+people.fallback);
    const form=page.locator('form.module-form');await expect(form).toBeVisible();
    await form.locator('textarea[name=note]').fill('QA compatibilita fallback');
    await form.getByRole('button',{name:'Salva modifiche',exact:true}).click();
    await page.waitForURL(u=>u.pathname==='/gestionale/soci/'+people.fallback&&u.searchParams.get('msg')==='elemento_salvato',{timeout:30000});
    const after=await readRow(rows.fallback);assert.equal(after.note,'QA compatibilita fallback');assert.equal(after.persona_id,before.persona_id);assert.equal(after.stagione_id,before.stagione_id);assert.equal(after.revisione_sempl,before.revisione_sempl+1);
    // Old app on expanded schema must not bypass the new structural guard.
    await page.goto(baseline+'/gestionale/moduli/adesioni?edit='+rows.fallback);
    await page.locator('form.module-form select[name=persona_id]').selectOption(people.noSeason);
    await page.locator('form.module-form').getByRole('button',{name:'Salva modifiche',exact:true}).click();
    await expect(page.locator('form.module-form [role=alert]').first()).toBeVisible();
    assert.deepEqual(await readRow(rows.fallback),after);
    assert.deepEqual(await linkedSnapshot(),f.before);
    console.log('PASS SEMPL008 residual application fallback 99131d8: ordinary save works; structural reassignment rejected; no data restoration');
   }finally{await browser.close();}
  }else{
   const a=await session(chromium,{width:1440,height:1000},baseline),b=await session(chromium,{width:1440,height:1000},candidate);
   const routes=[detail(people.fallback),'/gestionale/moduli/adesioni?edit='+rows.fallback,'/gestionale/adesioni-da-gestire?tipo=adesioni&persona='+people.board];
   const median=x=>[...x].sort((a,b)=>a-b)[Math.floor(x.length/2)],p95=x=>[...x].sort((a,b)=>a-b)[Math.ceil(.95*x.length)-1];
   const samples=[];
   async function measure(page,origin,path){
    const start=performance.now(),response=await page.goto(origin+path,{waitUntil:'domcontentloaded'});
    assert.equal(response?.status(),200);assert.equal(new URL(page.url()).pathname,path.split('?')[0]);
    await expect(page.getByRole('heading',{level:1}).first()).toBeVisible();
    return performance.now()-start;
   }
   try{
    for(const [index,path] of routes.entries()){
     await measure(a.page,baseline,path);await measure(b.page,candidate,path);
     const m={base:[],candidate:[]};
     for(let i=0;i<21;i++){
      if(i%2){m.candidate.push(await measure(b.page,candidate,path));m.base.push(await measure(a.page,baseline,path));}
      else{m.base.push(await measure(a.page,baseline,path));m.candidate.push(await measure(b.page,candidate,path));}
     }
     const row={route:index+1,n:21,baselineMedian:median(m.base),candidateMedian:median(m.candidate),baselineP95:p95(m.base),candidateP95:p95(m.candidate)};
     row.medianDelta=(row.candidateMedian/row.baselineMedian-1)*100;row.p95Delta=(row.candidateP95/row.baselineP95-1)*100;
     row.withinD18=row.medianDelta<=3&&row.p95Delta<=5;samples.push(row);console.log(JSON.stringify(row));
    }
    await writeFile(join(e.QA_WORK_DIR,'sempl-a-residual-performance.json'),JSON.stringify(samples,null,2));
    assert.deepEqual(await linkedSnapshot(),f.before);
    // This is a focused comparison on expanded schema, not final package G4.
    assert.ok(samples.every(x=>x.withinD18),'D18 focused tolerance exceeded or measurement inconclusive; do not certify performance');
    console.log('PASS D18 focused paired browser measurements on the same expanded schema and fixture');
   }finally{await a.browser.close();await b.browser.close();}
  }
 }else throw Error('Unknown mode');
}finally{await db.end();}
