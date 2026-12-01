// Focused SEMPL-008: local Supabase only; synthetic accounts, no hosted credentials.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createClient} from '@supabase/supabase-js';
import {PDFDocument} from 'pdf-lib';
import pg from 'pg';
const e=process.env,mode=process.argv[2],url=new URL(e.NEXT_PUBLIC_SUPABASE_URL),dbUrl=new URL(e.QA_DB_URL);
assert.equal(e.QA_ISOLATED_ENV,'true');assert.equal(e.MEMBER_QA_LOCAL_ONLY,'1');
assert.equal(e.SC_STRUCTURAL_RPC+'/'+e.SC_STRUCTURAL_RPC_RELEASE,'false/false');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname)&&url.port==='54321'&&['127.0.0.1','localhost'].includes(dbUrl.hostname)&&dbUrl.port==='54322');
const db=new pg.Client({connectionString:dbUrl.href});await db.connect();
const client=key=>createClient(url.href,key,{auth:{persistSession:false,autoRefreshToken:false}});
const service=client(e.SUPABASE_SERVICE_ROLE_KEY);
const ok=async p=>{const r=await p;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data;};
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const file=join(e.QA_WORK_DIR,'sempl008-fixture.json');
const read=async()=>JSON.parse(await readFile(file,'utf8'));
const store=async f=>writeFile(file,JSON.stringify(f),{mode:0o600});
async function login(account){const api=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);await ok(api.auth.signInWithPassword({email:account.email,password:account.password}));return api;}
async function person(tag){const id=randomUUID();await db.query("insert into public.persone(id,nome,cognome,data_nascita) values($1,'QA SEMPL',$2,'1990-01-01')",[id,tag+' '+id]);return id;}
async function adhesion(api,person,season,state='da_perfezionare'){return (await ok(api.from('adesioni').insert({persona_id:person,stagione_id:season,stato:state}).select('id').single())).id;}
async function snapshot(f){
 const body=await val("select jsonb_build_object('adesione',(select to_jsonb(a)-'revisione_sempl' from public.adesioni a where a.id=$1),'tesseramenti',(select jsonb_agg(to_jsonb(t) order by t.id) from public.tesseramenti t where t.adesione_id=$1),'quote',(select jsonb_agg(to_jsonb(q) order by q.id) from public.quote_associative q where q.persona_id=$2 and q.stagione_id=$3),'pagamenti',(select jsonb_agg(to_jsonb(p) order by p.id) from public.pagamenti p where p.persona_id=$2),'iscrizioni',(select jsonb_agg(to_jsonb(i) order by i.id) from public.iscrizioni_corsi i where i.persona_id=$2),'documenti',(select jsonb_agg(to_jsonb(d) order by d.id) from public.documenti d where d.persona_id=$2))",[f.linked,f.accounts.socio.person,f.season]);
 const blob=await ok(service.storage.from('sesto-documenti').download(f.docPath));
 return {body,hash:createHash('sha256').update(Buffer.from(await blob.arrayBuffer())).digest('hex')};
}
try{
 if(mode==='seed'){
  const accounts={};
  for(const role of ['amministratore','segreteria','istruttore','socio']){
   const email='sempl-'+randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID();
   const {user}=await ok(service.auth.admin.createUser({email,password,email_confirm:true})),id=await person(role);
   await db.query("insert into public.ruoli_utente(utente_id,ruolo) values($1,$2)",[user.id,role]);
   await db.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'titolare')",[user.id,id]);
   accounts[role]={email,password,person:id,user:user.id};
  }
  const admin=await login(accounts.amministratore),staff=await login(accounts.segreteria);
  await db.query("update public.stagioni set attiva=false where attiva");
  const season=await val("insert into public.stagioni(nome,dal,al,attiva) values($1,current_date-30,current_date+90,true) returning id",['QA SEMPL '+randomUUID()]);
  const otherSeason=await val("insert into public.stagioni(nome,dal,al,attiva) values($1,current_date+100,current_date+190,false) returning id",['QA SEMPL altra '+randomUUID()]);
  const linked=await adhesion(staff,accounts.socio.person,season,'attiva');
  const issuer=(await ok(admin.from('enti_tesseramento_p321').select('id').eq('nome','FIPSAS').maybeSingle()))??await ok(admin.from('enti_tesseramento_p321').insert({nome:'FIPSAS',ambito_numero:'globale',numero_obbligatorio:true,numero_case_sensitive:false,regola_scadenza:'manuale'}).select('id').single());
  const today=await val("select (current_date-1)::text"),end=await val("select (current_date+30)::text");
  await ok(staff.rpc('registra_tesseramenti_p321',{p_ente:issuer.id,p_righe:[{richiesta_id:randomUUID(),adesione_id:linked,numero:randomUUID(),emessa:await val("select (current_date-15)::text"),scade:end,stato:'attiva',note:null}]}));
  const quota=await ok(staff.from('quote_associative').insert({persona_id:accounts.socio.person,stagione_id:season,importo_dovuto:100}).select('id').single());
  await ok(staff.rpc('registra_pagamento_guidato',{p_persona:accounts.socio.person,p_quota:quota.id,p_addebito:null,p_importo:20,p_data:today,p_metodo:'contanti',p_riferimento:'QA sintetica',p_note:null,p_richiesta_id:randomUUID()}));
  await db.query("insert into public.qualifiche_istruttori(persona_id,titolo) values($1,'QA SEMPL')",[accounts.istruttore.person]);
  const catalog=await val("insert into public.corsi(nome,tipo) values($1,'APNEA') returning id",['QA SEMPL '+randomUUID()]);
  const edition=await ok(admin.from('edizioni_corsi').insert({corso_id:catalog,stagione_id:season,nome:'QA SEMPL corso',inizio:today,fine:end,direttore_id:accounts.istruttore.person,stato:'attivo'}).select('id').single());
  await ok(staff.from('iscrizioni_corsi').insert({edizione_id:edition.id,persona_id:accounts.socio.person,stato:'iscritto'}).select('id').single());
  const pdf=await PDFDocument.create();pdf.addPage();const bytes=Buffer.from(await pdf.save());
  const docPath='qa-sem-008/'+randomUUID()+'.pdf';
  await ok(service.storage.from('sesto-documenti').upload(docPath,bytes,{contentType:'application/pdf'}));
  await db.query("insert into public.documenti(nome,categoria,ambito,visibilita,persona_id,percorso_storage,mime,dimensione_bytes,caricato_da,impronta_invii_p0) values('QA SEMPL','QA','amministrativo','staff',$1,$2,'application/pdf',$3,$4,$5)",[accounts.socio.person,docPath,bytes.length,accounts.amministratore.user,createHash('sha256').update(bytes).digest('hex')]);
  const people={};const rows={};
  for(const key of ['fresh','race','history','quote','browser','browserTarget','target','unused']){people[key]=await person(key);if(!['browserTarget','target','unused'].includes(key))rows[key]=await adhesion(staff,people[key],season);}
  await ok(staff.from('adesioni').update({note:'QA stato precedente'}).eq('id',rows.history).select('id').single());
  await ok(staff.from('quote_associative').insert({persona_id:people.quote,stagione_id:season,importo_dovuto:10}).select('id').single());
  await store({accounts,season,otherSeason,linked,docPath,people,rows});
  console.log('PASS synthetic fixtures with actual membership, payment, course, card and local document');
 }else if(mode==='snapshot'){
  const f=await read();f.before=await snapshot(f);await store(f);
  assert.ok(f.before.body.tesseramenti?.length&&f.before.body.pagamenti?.length&&f.before.body.iscrizioni?.length&&f.before.body.documenti?.length);
  console.log('PASS snapshot of real related synthetic rows and document bytes before candidate');
 }else if(mode==='verify'){
  const f=await read(),admin=await login(f.accounts.amministratore),staff=await login(f.accounts.segreteria),member=await login(f.accounts.socio),anon=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  assert.deepEqual(await snapshot(f),f.before);
  const get=async id=>await ok(staff.from('adesioni').select('id,persona_id,stagione_id,stato,verbale_cda_id,note,data_approvazione,revisione_sempl').eq('id',id).single());
  const denied=async(api,id,patch,code)=>{const r=await api.from('adesioni').update(patch).eq('id',id).select('id');assert.ok(r.error||!r.data?.length);if(code)assert.equal(r.error?.code,code);};
  const pristine=await get(f.rows.fresh);assert.equal(pristine.revisione_sempl,1);
  await denied(staff,f.rows.fresh,{persona_id:f.people.target},'P3901');
  await denied(admin,f.rows.fresh,{stagione_id:f.otherSeason},'P3901');
  await denied(member,f.linked,{persona_id:f.people.target});
  await denied(anon,f.rows.fresh,{persona_id:f.people.target});
  await denied(staff,f.linked,{persona_id:f.people.target});
  assert.deepEqual(await get(f.rows.fresh),pristine);
  assert.deepEqual(await snapshot(f),f.before);
  const rpc=(api,id,rev,p,season,conferma=true)=>api.rpc('rettifica_adesione_strutturale_sempl',{p_id:id,p_revisione:rev,p_persona:p,p_stagione:season,p_motivo:'QA rettifica sintetica',p_conferma:conferma});
  assert.equal((await rpc(staff,f.rows.fresh,1,f.people.target,f.otherSeason)).error?.code,'42501');
  assert.ok((await rpc(anon,f.rows.fresh,1,f.people.target,f.otherSeason)).error);
  assert.equal((await rpc(admin,f.rows.fresh,1,f.people.target,f.otherSeason,false)).error?.code,'P3904');
  assert.equal((await rpc(admin,f.rows.history,1,f.people.unused,f.otherSeason)).error?.code,'P3903');
  assert.equal((await rpc(admin,f.rows.quote,1,f.people.unused,f.otherSeason)).error?.code,'P3903');
  assert.equal((await rpc(admin,f.linked,1,f.people.unused,f.otherSeason)).error?.code,'P3903');
  const corrected=await ok(rpc(admin,f.rows.fresh,1,f.people.target,f.otherSeason));
  assert.equal(corrected.id,f.rows.fresh);assert.equal(corrected.persona_id,f.people.target);assert.equal(corrected.stagione_id,f.otherSeason);assert.equal(corrected.revisione_sempl,2);
  const audit=(await db.query('select * from sempl_a_private.rettifiche_adesione where id=$1',[corrected.rettifica_id])).rows;
  assert.equal(audit.length,1);assert.equal(audit[0].operatore_id,f.accounts.amministratore.user);assert.equal(audit[0].persona_prima,f.people.fresh);assert.equal(audit[0].persona_dopo,f.people.target);assert.ok(audit[0].applicata_il);assert.equal(audit[0].motivo,'QA rettifica sintetica');
  assert.equal((await rpc(admin,f.rows.fresh,1,f.people.unused,f.otherSeason)).error?.code,'P3902');
  assert.equal(await val("select count(*)::int from sempl_a_private.rettifiche_adesione where adesione_id=$1",[f.rows.fresh]),1);
  assert.equal(await val("select has_table_privilege('authenticated','sempl_a_private.rettifiche_adesione','INSERT')"),false);
  assert.equal(await val("select has_table_privilege('authenticated','sempl_a_private.rettifiche_adesione','SELECT')"),false);
  assert.ok((await admin.schema('sempl_a_private').from('rettifiche_adesione').select('id')).error);
  console.log('PASS SEMPL-008 direct API, administrator exception, private audit, linked and historical rejection');
  const race=await get(f.rows.race),update=(api,note,rev)=>api.from('adesioni').update({note}).eq('id',race.id).eq('revisione_sempl',rev).select('id,revisione_sempl');
  const results=await Promise.all([update(staff,'QA A',race.revisione_sempl),update(admin,'QA B',race.revisione_sempl)]);
  assert.ok(results.every(r=>!r.error||['40001','40P01'].includes(r.error.code)));
  assert.equal(results.filter(r=>r.data?.length===1).length,1);
  const winner=await get(race.id);assert.equal(winner.revisione_sempl,race.revisione_sempl+1);
  await ok(update(staff,race.note,winner.revisione_sempl));
  const restored=await get(race.id);assert.equal(restored.note,race.note);assert.equal(restored.revisione_sempl,race.revisione_sempl+2);
  assert.deepEqual(await ok(update(admin,'QA stale',race.revisione_sempl)),[]);
  assert.deepEqual(await get(race.id),restored);
  assert.deepEqual(await snapshot(f),f.before);
  console.log('PASS concurrent CAS, ABA rejection and all linked data and bytes unchanged');
 }else if(mode==='browser'){
  const f=await read(),{chromium,webkit,expect}=await import('@playwright/test');
  for(const [engine,viewport] of [[chromium,{width:1440,height:1000}],[webkit,{width:390,height:844}],[webkit,{width:834,height:1112}]]){
   const browser=await engine.launch();
   try{
    for(const role of ['segreteria','amministratore']){
     const context=await browser.newContext({viewport}),page=await context.newPage(),errors=[];
     page.on('pageerror',err=>errors.push(err.message));
     await page.goto('http://127.0.0.1:3314/accedi');
     await page.locator('input[name=email]').first().fill(f.accounts[role].email);
     await page.locator('input[name=password]').fill(f.accounts[role].password);
     await page.getByRole('button',{name:'Accedi',exact:true}).click();
     await page.waitForURL(u=>!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});
     const route='/gestionale/moduli/adesioni?edit='+f.rows.browser+'&persona='+f.people.browser;
     await page.goto('http://127.0.0.1:3314'+route);
     const identity=page.getByRole('group',{name:'Identità dell’adesione'});
     await expect(identity).toBeVisible();await expect(identity.locator('input[readonly]')).toHaveCount(2);
     const advanced=page.getByText('Rettifica strutturale eccezionale (amministratore)',{exact:true});
     if(role==='amministratore')await expect(advanced).toBeVisible();else await expect(advanced).toHaveCount(0);
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'unexpected horizontal scroll');
     assert.deepEqual(errors,[]);
     await context.close();
    }
   }finally{await browser.close();}
  }
  const browser=await chromium.launch();
  try{
   const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();
   await page.goto('http://127.0.0.1:3314/accedi');await page.locator('input[name=email]').first().fill(f.accounts.amministratore.email);await page.locator('input[name=password]').fill(f.accounts.amministratore.password);await page.getByRole('button',{name:'Accedi',exact:true}).click();await page.waitForURL(u=>!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});
   await page.goto('http://127.0.0.1:3314/gestionale/moduli/adesioni?edit='+f.rows.browser+'&persona='+f.people.browser);
   await page.getByText('Rettifica strutturale eccezionale (amministratore)',{exact:true}).click();
   const form=page.locator('details').filter({hasText:'Rettifica strutturale eccezionale (amministratore)'}).locator('form');
   await form.locator('select[name=persona_id]').selectOption(f.people.browserTarget);
   await form.locator('textarea[name=motivo]').fill('QA errore di selezione sintetico');
   await form.locator('input[name=conferma]').check();
   await form.getByRole('button',{name:'Registra rettifica'}).click();
   await page.waitForURL(u=>u.pathname==='/gestionale/soci/'+f.people.browserTarget,{timeout:30000});
   const row=(await db.query('select persona_id,revisione_sempl from public.adesioni where id=$1',[f.rows.browser])).rows[0];
   assert.equal(row.persona_id,f.people.browserTarget);assert.equal(row.revisione_sempl,2);
   await context.close();
  }finally{await browser.close();}
  console.log('PASS Chromium desktop, WebKit phone and tablet, admin-only correction and persisted target redirect');
 }else throw Error('Unknown mode');
}finally{await db.end();}
