// Focused isolated QA. Real session/RLS, synthetic records only, no application submission.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import pg from 'pg';
import {chromium,webkit,devices,expect} from '@playwright/test';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL,anon=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,service=process.env.SUPABASE_SERVICE_ROLE_KEY,dbUrl=process.env.QA_DB_URL;
assert.ok(process.env.QA_ISOLATED_ENV==='true'&&process.env.MEMBER_QA_LOCAL_ONLY==='1'&&url&&dbUrl&&['localhost','127.0.0.1'].includes(new URL(url).hostname)&&['localhost','127.0.0.1'].includes(new URL(dbUrl).hostname)&&anon&&service,'Only isolated local DB');
assert.equal(process.env.SC_STRUCTURAL_RPC+'/'+process.env.SC_STRUCTURAL_RPC_RELEASE,'false/false');
assert.equal(process.env.EMAIL_AUTOMATIC_NOTIFICATIONS,'false');
const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}}),root=new pg.Client({connectionString:dbUrl}),origin='http://127.0.0.1:3314';
await root.connect();
const scalar=async(q,args=[])=>Object.values((await root.query(q,args)).rows[0])[0];
const ok=async(q)=>{const r=await q;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data;};
try{
 await root.query("update public.stagioni set attiva=false where attiva");
 const season=await scalar("insert into public.stagioni(nome,dal,al,attiva) values($1,current_date-30,current_date+90,true) returning id",['QA UX '+randomUUID()]);
 const states=[
  ['none',null,false,'Richiedi adesione','/richiesta/nuova','Compila la domanda'],
  ['draft','bozza',false,'Continua la domanda','/richiesta/nuova','Compila la domanda'],
  ['integration','integrazione_richiesta',false,'Completa la domanda','/richiesta/nuova','Completa la tua domanda'],
  ['sent','inviata',false,'Vedi stato domanda','/richiesta/stato','Domanda inviata'],
  ['review','in_verifica',false,'Vedi stato domanda','/richiesta/stato','La tua domanda'],
  ['approved','approvata',false,'Vedi la domanda','/richiesta/stato','La tua domanda'],
  ['rejected','respinta',false,'Vedi esito domanda','/richiesta/stato','La tua domanda'],
  ['historical',null,true,'Adesioni e tessere','/area-personale?tab=tessere','Adesioni e tesseramenti della stagione']
 ];
 const cases=[];
 for(const [name,state,active,label,target,heading] of states){
  const email='ux-fix-'+randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID(),person=randomUUID();
  const {user}=await ok(db.auth.admin.createUser({email,password,email_confirm:true}));
  await root.query("insert into public.persone(id,nome,cognome,data_nascita) values($1,'QA',$2,'1990-01-01')",[person,'UX '+name]);
  await root.query("insert into public.ruoli_utente(utente_id,ruolo) values($1,'socio')",[user.id]);
  await root.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'titolare')",[user.id,person]);
  if(active)await root.query("insert into public.adesioni(persona_id,stagione_id,stato) values($1,$2,'attiva')",[person,season]);
  if(state)await root.query("insert into public.richieste(utente_id,persona_id,stato,nome,cognome,data_nascita,luogo_nascita,indirizzo,cap,comune,telefono,presa_visione,flag_statuto,flag_privacy,versione_statuto,versione_privacy,data_accettazione,inviata_il,nota_pubblica,stato_nascita) values($1,$2,$3::public.stato_domanda,'QA',$4,'1990-01-01','Roma','Via QA','00100','Roma','0000000000',true,true,true,'TEST-COLLAUDO-1','TEST-COLLAUDO-1',now(),case when $3::public.stato_domanda='bozza'::public.stato_domanda then null else now() end,'QA sintetica','Italia')",[user.id,person,state,'UX '+name]);
  cases.push({name,state,active,label,target,heading,email,password,person,user:user.id});
 }
 const family=randomUUID(),guardian=cases.find(c=>c.name==='historical');
 await root.query("insert into public.persone(id,nome,cognome,data_nascita) values($1,'QA','Familiare Adaptive','2020-01-01')",[family]);
 await root.query("insert into public.relazioni_tutori(minore_id,tutore_id,parentela) values($1,$2,'genitore')",[family,guardian.person]);
 await root.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'tutore')",[guardian.user,family]);
 const ids=cases.map(c=>c.user),people=[...cases.map(c=>c.person),family];
 const snapshot=()=>scalar("select jsonb_build_object('richieste',(select jsonb_agg(to_jsonb(r) order by r.id) from public.richieste r where r.utente_id=any($1::uuid[])),'adesioni',(select jsonb_agg(to_jsonb(a) order by a.id) from public.adesioni a where a.persona_id=any($2::uuid[])),'links',(select jsonb_agg(to_jsonb(l) order by l.utente_id,l.persona_id) from public.collegamenti_persone l where l.utente_id=any($1::uuid[])))",[ids,people]);
 const before=await snapshot();
 const paths=['/area-personale','/area-personale/corsi','/area-personale/calendario','/area-personale/profilo'];
 for(const [device,engine,options,navLabel,selected] of [
  ['desktop',chromium,{viewport:{width:1440,height:1000}},'Navigazione area utente',cases],
  ['iPad',webkit,{...devices['iPad Mini']},'Navigazione rapida mobile',cases.filter(c=>['none','approved','historical'].includes(c.name))],
  ['iPhone',webkit,{...devices['iPhone 13']},'Navigazione rapida mobile',cases.filter(c=>['none','draft','approved','historical'].includes(c.name))]
 ]){
  const browser=await engine.launch({headless:true});
  try{for(const scenario of selected){
   const ctx=await browser.newContext(options);
   try{
    const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.name));
    await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(scenario.email);await page.locator('input[name=password]').fill(scenario.password);await page.getByRole('button',{name:'Accedi',exact:true}).click();
    await page.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});
    const response=await page.goto(origin+'/area-personale',{waitUntil:'domcontentloaded'});assert.equal(response?.status(),200);
    await expect(page.getByRole('heading',{name:'Ciao, QA!',exact:true})).toBeVisible();
    const hero=page.locator('.sc-corsista-hero'),cta=hero.getByRole('link',{name:scenario.label,exact:true});
    await expect(hero).toBeVisible();await expect(cta).toBeVisible();await expect(hero.getByRole('link')).toHaveCount(1);
    await expect(cta).toHaveAttribute('href',scenario.active?'?tab=tessere':scenario.target);
    if(scenario.name!=='none')await expect(page.getByRole('link',{name:'Richiedi adesione',exact:true})).toHaveCount(0);
    const nav=page.getByRole('navigation',{name:navLabel});await expect(nav).toBeVisible();
    assert.deepEqual(await nav.locator('a').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href'))),paths);
    await expect(page.getByRole('link',{name:'Verbali e domande',exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'La tua situazione',exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Azioni da completare',exact:true})).toHaveCount(0);
    await expect(page.locator('.sc-adaptive-person')).toHaveCount(scenario.name==='historical'?2:1);
    await expect(page.locator('.sc-adaptive-status-grid')).toHaveCount(scenario.name==='historical'?2:1);
    await expect(page.locator('.sc-adaptive-dashboard .sc-nereia-project')).toHaveCount(0);
    await expect(page.locator('footer .sc-nereia-project')).toHaveCount(0);
    if(device==='desktop'){
     await expect(page.locator('.sc-user-rail .sc-nereia-project')).toBeVisible();
     const rail=await page.locator('.sc-user-sidebar').boundingBox(),project=await page.locator('.sc-user-rail .sc-nereia-project').boundingBox();
     assert.ok(project.y>=rail.y+rail.height-1,'Nereia below navigation');
    }else{
     await expect(page.locator('.sc-user-rail')).toBeHidden();
     await page.getByRole('button',{name:'Apri menu',exact:true}).click();
     await expect(page.locator('#sc-mobile-menu .sc-nereia-project')).toBeVisible();
     await page.getByRole('button',{name:'Chiudi menu',exact:true}).click();
    }
    if(scenario.name==='historical'){
     const selector=page.getByRole('navigation',{name:'Seleziona persona'});
     await expect(selector.getByRole('link')).toHaveCount(2);
     await expect(page.locator('#sc-person-'+family).getByRole('link',{name:'Carica certificato'})).toHaveAttribute('href','/area-personale/certificato?persona='+family);
     await expect(page.locator('#sc-person-'+family).getByRole('link',{name:'Dettaglio quote e saldi'})).toHaveAttribute('href','?tab=quote&persona='+family);
    }else await expect(page.getByRole('navigation',{name:'Seleziona persona'})).toHaveCount(0);
    await expect(page.getByRole('heading',{name:'Prossima lezione',exact:true})).toBeVisible();
    const layout=await cta.evaluate(el=>{const r=el.getBoundingClientRect(),hero=el.closest('.sc-corsista-hero'),doc=document.documentElement;return {height:r.height,width:r.width,x:r.x,right:r.right,y:r.y,bottom:r.bottom,viewport:doc.clientWidth,viewportHeight:window.innerHeight,scrollWidth:doc.scrollWidth,gradient:getComputedStyle(hero).backgroundImage};});
    assert.ok(layout.height>=44&&layout.width>0&&layout.x>=-1&&layout.right<=layout.viewport+1,device+' CTA geometry');
    assert.ok(layout.scrollWidth<=layout.viewport+1,device+' horizontal overflow');
    assert.ok(layout.gradient.includes('linear-gradient'),device+' Marine Premium style applied');
    assert.ok(layout.y<layout.viewportHeight,device+' CTA visible before scrolling');
    if(device==='desktop'&&scenario.name==='none'){await cta.focus();await cta.press('Enter');}else await cta.click();
    await expect(page).toHaveURL(origin+scenario.target);
    await expect(page.getByRole('heading',{name:scenario.heading,exact:true})).toBeVisible();
    if(scenario.target==='/richiesta/nuova'){await expect(page.locator('form.sc-application')).toBeVisible();await expect(page.locator('input[name=nome]')).toBeVisible();}
    if(scenario.name==='historical'){
     await page.goto(origin+'/area-personale/profilo?persona='+family);
     await expect(page.getByRole('link',{name:'Verbali e domande',exact:true})).toBeVisible();
     await expect(page.getByRole('navigation',{name:'Seleziona profilo'}).getByRole('link',{name:'QA Familiare Adaptive',exact:true})).toHaveAttribute('aria-current','page');
    }
    assert.deepEqual(errors,[],device+' page errors');
    console.log('PASS UX-FIX-01 '+device+' '+scenario.name+' primary link, route, four destinations, responsive geometry, CdA entry');
   }finally{await ctx.close();}
  }}finally{await browser.close();}
 }
 assert.deepEqual(await snapshot(),before,'Navigation must not change requests, membership or linked persons');
 console.log('PASS UX-FIX-01 synthetic data unchanged; no application submission');
}finally{await root.end();}
