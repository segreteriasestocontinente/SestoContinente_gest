// Collaudo esclusivamente locale, dati sintetici. Nessuna credenziale hosted.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL,anon=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,service=process.env.SUPABASE_SERVICE_ROLE_KEY,dbUrl=process.env.QA_DB_URL;
assert.ok(process.env.QA_ISOLATED_ENV==='true'&&process.env.MEMBER_QA_LOCAL_ONLY==='1'&&url&&dbUrl&&['localhost','127.0.0.1'].includes(new URL(url).hostname)&&['localhost','127.0.0.1'].includes(new URL(dbUrl).hostname)&&anon&&service,'Solo database locale isolato');
const client=key=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}}),db=client(service),guest=client(anon);
const ok=async q=>{const r=await q;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data;};
const denied=async q=>{const r=await q;assert.ok(r.error||Array.isArray(r.data)&&r.data.length===0,'Operazione inattesa consentita');};
const root=new pg.Client({connectionString:dbUrl});await root.connect();
const scalar=async(sql,args=[])=>Object.values((await root.query(sql,args)).rows[0])[0];
try{
 const today=await scalar("select ((now() AT TIME ZONE 'Europe/Rome')::date)::text");
 const date=async n=>scalar("select ($1::date+$2::int)::text",[today,n]);
 const accounts={};
 for(const role of ['amministratore','segreteria','istruttore','socio']){
  const email='riserva-'+randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID();
  const {user}=await ok(db.auth.admin.createUser({email,password,email_confirm:true}));const person=randomUUID();
  await root.query("insert into public.persone(id,nome,cognome,data_nascita) values($1,'QA',$2,'1990-01-01')",[person,role+' '+person]);
  await root.query("insert into public.ruoli_utente(utente_id,ruolo) values($1,$2)",[user.id,role]);
  await root.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'titolare')",[user.id,person]);
  const api=client(anon);await ok(api.auth.signInWithPassword({email,password}));accounts[role]={api,person,user:user.id,email,password};
 }
 const admin=accounts.amministratore,staff=accounts.segreteria,member=accounts.socio,teacher=accounts.istruttore;
 await root.query("update public.stagioni set attiva=false where attiva");
 const season=await scalar("insert into public.stagioni(nome,dal,al,attiva) values($1,$2,$3,true) returning id",['QA riserva '+randomUUID(),await date(-30),await date(90)]);
 const adhesion=await scalar("insert into public.adesioni(persona_id,stagione_id,stato) values($1,$2,'attiva') returning id",[member.person,season]);
 await root.query("insert into public.qualifiche_istruttori(persona_id,titolo) values($1,'QA istruttore')",[teacher.person]);
 const catalog=await scalar("insert into public.corsi(nome,tipo) values($1,'APNEA') returning id",['QA '+randomUUID()]);
 const start=await date(7),end=await date(30);
 const edition=await ok(admin.api.from('edizioni_corsi').insert({corso_id:catalog,stagione_id:season,nome:'QA riserva '+randomUUID(),inizio:start,fine:end,direttore_id:teacher.person,stato:'programmato'}).select('id').single());

 const issuerRow={ambito_numero:'globale',numero_obbligatorio:true,numero_case_sensitive:false,regola_scadenza:'manuale'};
 const existing=await ok(admin.api.from('enti_tesseramento_p321').select('id,nome').eq('nome','FIPSAS').maybeSingle());
 const issuer=existing??await ok(admin.api.from('enti_tesseramento_p321').insert({...issuerRow,nome:'FIPSAS'}).select('id,nome').single());

 assert.equal(process.env.SC_STRUCTURAL_RPC,'false');assert.equal(process.env.SC_STRUCTURAL_RPC_RELEASE,'false');
 const family=randomUUID();
 await root.query("insert into public.persone(id,nome,cognome,data_nascita) values($1,'QA','Familiare','2020-01-01')",[family]);
 await root.query("insert into public.relazioni_tutori(minore_id,tutore_id,parentela) values($1,$2,'genitore')",[family,member.person]);
 await root.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'tutore')",[member.user,family]);
 await root.query("insert into public.adesioni(persona_id,stagione_id,stato) values($1,$2,'attiva')",[family,season]);
 await ok(admin.api.from('regole_riserva_corso').insert({edizione_id:edition.id,ente_id:issuer.id,eta_minima:14,certificato_richiesto:true,brevetti_ammessi:[],fonte:'Fixture sintetica non normativa'}));
 const {chromium,webkit,devices,expect}=await import('@playwright/test');
 const candidate='http://127.0.0.1:3314',baseline='http://127.0.0.1:3315';
 const login=async(page,origin)=>{await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(member.email);await page.locator('input[name=password]').fill(member.password);await page.getByRole('button',{name:'Accedi',exact:true}).click();await page.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});};
 const open=async(page,origin,path)=>{const response=await page.goto(origin+path,{waitUntil:'domcontentloaded'});assert.equal(response?.status(),200,path);assert.equal(new URL(page.url()).pathname,path.split('?')[0]);await expect(page.locator('#sc-main h1').first()).toBeVisible();};
 const paths=['/area-personale','/area-personale/corsi','/area-personale/calendario','/area-personale/profilo'];
 for(const [name,engine,options,navLabel] of [['tablet',webkit,{...devices['iPad Mini']},'Navigazione rapida mobile'],['mobile',webkit,{...devices['iPhone 13']},'Navigazione rapida mobile'],['desktop',chromium,{viewport:{width:1440,height:1000}},'Navigazione area utente']]){
  const browser=await engine.launch({headless:true});
  try{const ctx=await browser.newContext(options);try{
   const page=await ctx.newPage();await login(page,candidate);await open(page,candidate,'/area-personale');
   const nav=page.getByRole('navigation',{name:navLabel});await expect(nav).toBeVisible();
   assert.deepEqual(await nav.locator('a').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href'))),paths);
   const calendar=nav.getByRole('link',{name:'Calendario',exact:true});
   if(name==='desktop'){await calendar.focus();await calendar.press('Enter');}else await calendar.click();
   await expect(page).toHaveURL(/\/area-personale\/calendario(?:\?|$)/);await expect(page.getByRole('heading',{name:'Prossime lezioni',exact:true})).toBeVisible();
   await open(page,candidate,'/area-personale/corsi?tab=lezioni');await expect(page.getByRole('heading',{name:'Prossime lezioni',exact:true})).toBeVisible();
   await open(page,candidate,'/area-personale/corsi?tab=catalogo');
   await page.getByRole('button',{name:'Richiedi iscrizione',exact:true}).first().click();const dialog=page.getByRole('dialog'),select=dialog.locator('select[name=persona_id]');
   await expect(select).toBeVisible();await expect(dialog.getByRole('button',{name:'Conferma richiesta'})).toBeDisabled();
   await select.selectOption(family);await expect(dialog.getByText('Età minima non raggiunta',{exact:false})).toBeVisible({timeout:30000});
   await select.selectOption(member.person);await expect(dialog.getByText('Certificato medico da verificare o rinnovare',{exact:false})).toBeVisible({timeout:30000});
   await expect(dialog.getByText('Età minima non raggiunta',{exact:false})).toHaveCount(0);
   await expect(dialog.getByRole('link',{name:'Consulta o rinnova il certificato'})).toHaveAttribute('href','/area-personale/certificato?persona='+member.person);
   if(name==='desktop'){await select.selectOption(family);await expect(dialog.getByText('Età minima non raggiunta',{exact:false})).toBeVisible({timeout:30000});await expect(dialog.getByRole('button',{name:'Conferma richiesta'})).toBeEnabled();await dialog.getByRole('button',{name:'Conferma richiesta'}).dblclick();await expect(page).toHaveURL(/tab=iscrizioni/);}
   console.log('PASS residual '+name+': four destinations, legacy calendar, family selection and contextual links');
  }finally{await ctx.close();}}finally{await browser.close();}
  // Desktop runs last; keep the synthetic pending request for the rollback comparison.
  if(name==='desktop'){
   const rows=(await root.query("select id,stato from public.iscrizioni_corsi where edizione_id=$1 and persona_id=$2",[edition.id,family])).rows;
   assert.equal(rows.length,1);assert.equal(rows[0].stato,'in_attesa');await denied(member.api.rpc('richiedi_iscrizione_corso',{p_edizione:edition.id,p_persona:family}));
   assert.equal(await scalar("select count(*)::int from public.iscrizioni_corsi where edizione_id=$1 and persona_id=$2",[edition.id,family]),1);
   console.log('PASS residual real UI submission, duplicate denial, approval unchanged');
  }
 }
 // Benchmark only G1 routes, same synthetic data and runner, production builds, warm both.
 const browser=await chromium.launch();
 try{const contexts={};for(const [name,origin] of [['baseline',baseline],['candidate',candidate]]){const ctx=await browser.newContext({viewport:{width:1440,height:1000}});const page=await ctx.newPage();await login(page,origin);contexts[name]={page,origin};}
 const median=a=>[...a].sort((x,y)=>x-y)[Math.floor(a.length/2)];
 const results=[];
 for(const path of ['/area-personale','/area-personale/corsi?tab=catalogo','/area-personale/profilo','/area-personale/corsi?tab=lezioni']){
  const times={baseline:[],candidate:[]};for(const c of Object.values(contexts))await open(c.page,c.origin,path);
  for(let i=0;i<5;i++){for(const key of i%2?['candidate','baseline']:['baseline','candidate']){const c=contexts[key],t=performance.now();await open(c.page,c.origin,path);times[key].push(performance.now()-t);}}
  const a=median(times.baseline),b=median(times.candidate);results.push({path,baselineMs:Math.round(a),candidateMs:Math.round(b)});
  // Local runner noise allowance: 20% or 100 ms, whichever is larger.
  assert.ok(b<=a+Math.max(a*.2,100),'G1 route regression '+JSON.stringify(results.at(-1)));
 }
 console.log('PASS residual comparative benchmark '+JSON.stringify(results));for(const c of Object.values(contexts))await c.page.context().close();
 }finally{await browser.close();}
 // Real rollback against the canonical definition captured before applying UX03.
 const request=await ok(member.api.rpc('richiedi_iscrizione_corso',{p_edizione:edition.id,p_persona:member.person}));
 const oldDef=await readFile(join(process.env.QA_WORK_DIR,'g1-original-blocchi.sql'),'utf8');
 const oldAcl=JSON.parse(await readFile(join(process.env.QA_WORK_DIR,'g1-original-acl.json'),'utf8'));
 const capture=()=>scalar("select jsonb_build_object('iscrizioni',(select jsonb_agg(to_jsonb(i) order by i.id) from public.iscrizioni_corsi i where edizione_id=$1),'regole',(select jsonb_agg(to_jsonb(r)) from public.regole_riserva_corso r where edizione_id=$1),'adesioni',(select jsonb_agg(to_jsonb(a) order by a.id) from public.adesioni a where stagione_id=$2))",[edition.id,season]);
 const before=await capture(),current=await scalar("select sesto_riserva_privata.blocchi($1::uuid,NULL,false)",[request]);
 await root.query('BEGIN');
 try{
  await root.query(oldDef);
  await root.query('DROP FUNCTION public.anteprima_requisiti_corso_ux(uuid,uuid)');
  await root.query('DROP FUNCTION sesto_riserva_privata.blocchi_contesto_ux(public.iscrizioni_corsi,date,boolean)');
  assert.deepEqual(await capture(),before);
  assert.deepEqual(await scalar("select sesto_riserva_privata.blocchi($1::uuid,NULL,false)",[request]),current);
  assert.deepEqual(await scalar("select coalesce(to_jsonb(proacl),'null'::jsonb) from pg_proc where oid='sesto_riserva_privata.blocchi(uuid,date,boolean)'::regprocedure"),oldAcl);
  assert.equal(await scalar("select to_regprocedure('public.anteprima_requisiti_corso_ux(uuid,uuid)') is null"),true);
  await root.query('COMMIT');
 }catch(e){await root.query('ROLLBACK');throw e;}
 console.log('PASS residual rollback: canonical rule definition, ACL, pending data and rule outcomes preserved');
}finally{await root.end();}
