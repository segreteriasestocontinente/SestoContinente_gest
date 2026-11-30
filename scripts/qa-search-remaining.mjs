// Remaining search cases only; no production endpoint or credentials.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {chromium,webkit,devices,expect} from '@playwright/test';
import pg from 'pg';
const e=process.env,api=new URL(e.NEXT_PUBLIC_SUPABASE_URL||'http://invalid'),dbUrl=new URL(e.QA_DB_URL||'http://invalid'),origin='http://127.0.0.1:3314';
assert.equal(e.QA_ISOLATED_ENV,'true');assert.equal(e.MEMBER_QA_LOCAL_ONLY,'1');assert.equal(e.SESTO_EMAIL_MODE,'simulate');
assert.equal(e.SC_STRUCTURAL_RPC,'false');assert.equal(e.SC_STRUCTURAL_RPC_RELEASE,'false');
assert.ok(['127.0.0.1','localhost'].includes(api.hostname)&&api.port==='54321'&&['127.0.0.1','localhost'].includes(dbUrl.hostname)&&dbUrl.port==='54322'&&dbUrl.pathname==='/postgres');
const admin=createClient(api.href,e.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const db=new pg.Client({connectionString:dbUrl.href});await db.connect();
const ok=async p=>{const r=await p;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data;};
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const password='QA-Local-'+randomUUID();
async function account(role,nome,cognome){
 const email='secondary-search-'+randomUUID()+'@example.invalid',person=randomUUID();
 const {user}=await ok(admin.auth.admin.createUser({email,password,email_confirm:true}));
 await db.query('insert into persone(id,nome,cognome) values($1,$2,$3)',[person,nome,cognome]);
 await db.query("insert into collegamenti_persone values($1,$2,'titolare')",[user.id,person]);
 await db.query('insert into ruoli_utente(utente_id,ruolo) values($1,$2)',[user.id,role]);
 const client=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 await ok(client.auth.signInWithPassword({email,password}));
 return {id:user.id,person,email,client};
}
let engine;
try{
 const staff=await account('amministratore','Éva','D’Angelo'),member=await account('socio','Mario','Ricerca');
 const applicant=await ok(admin.auth.admin.createUser({email:'applicant-'+randomUUID()+'@example.invalid',password,email_confirm:true}));
 const request=randomUUID();
 await ok(admin.from('richieste').insert({id:request,utente_id:applicant.user.id,stato:'in_verifica',nome:'Éva',cognome:'D’Angelo',data_nascita:'1990-01-01',luogo_nascita:'Reggio Emilia',codice_fiscale:'DNGVAE90A41H223Z',indirizzo:'Via QA',cap:'42100',comune:'Reggio Emilia',telefono:'000',presa_visione:true,informativa_versione:'QA',flag_statuto:true,flag_privacy:true,versione_statuto:'QA',versione_privacy:'QA'}));
 const pool=await val("insert into piscine(nome,indirizzo) values('Piscina Máré QA','Via Capri') returning id");
 assert.equal(await val("select nome ilike '%mare%' from piscine where id=$1",[pool]),false);
 console.log('REPRO: dedicated pools ILIKE omits accented name');
 const movement=await val("insert into movimenti_economici(data_movimento,tipo,categoria,descrizione,importo,metodo) values(current_date,'entrata','QA ricerca','Quota Máré ricerca',17,'contanti') returning id");
 const season=await val("update stagioni set dal=current_date-30,al=current_date+100 where attiva returning id");
 await db.query("insert into qualifiche_istruttori(persona_id,titolo) values($1,'Qualifica QA ricerca')",[staff.person]);
 const catalog=await val("insert into corsi(nome,tipo) values($1,'APNEA') returning id",['Catalogo ricerca '+randomUUID()]);
 const edition=await val("insert into edizioni_corsi(corso_id,stagione_id,nome,inizio,fine,direttore_id) values($1,$2,'Edizione Máré QA',current_date,current_date+10,$3) returning id",[catalog,season,staff.person]);
 const module=await val("insert into moduli_didattici(pre_id,tipo,codice,titolo,descrizione) values('QASRCH','Teoria','QA-SRCH','Tecnica Máré','Esercizio Capri') returning id");
 const equipment=await val("insert into attrezzature(codice,categoria,marca,modello,matricola) values('QA-GLOB-1','GAV','Máré','Elite','SR-GLOB-123') returning id");
 const privateDoc=randomUUID();
 await ok(admin.from('documenti').insert({id:privateDoc,nome:'Máré globprivqa',categoria:'Materiale didattico',ambito:'personale',visibilita:'proprietario',utente_id:member.id,persona_id:member.person,percorso_storage:member.id+'/qa/'+privateDoc+'.pdf',mime:'application/pdf',dimensione_bytes:64,caricato_da:member.id}));
 const before=await val("select jsonb_build_object('request',(select to_jsonb(r) from richieste r where id=$1),'pool',(select to_jsonb(p) from piscine p where id=$2),'equipment',(select to_jsonb(a) from attrezzature a where id=$3))",[request,pool,equipment]);
 for(const [name,browser,config] of [['desktop',chromium,{viewport:{width:1440,height:1000}}],['iPad',webkit,devices['iPad (gen 7)']],['iPhone',webkit,devices['iPhone 13']]]){
  engine=await browser.launch();
  async function login(account){
   const ctx=await engine.newContext(config),page=await ctx.newPage();
   await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(account.email);await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:'Accedi',exact:true}).click();
   await page.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});return {ctx,page};
  }
  const a=await login(staff),p=a.page;
  if(name!=='desktop'){
   await p.goto(origin+'/gestionale/moduli/anagrafiche?q='+encodeURIComponent("eva d'angelo"));
   await expect(p.getByRole('table').getByText(/D’Angelo/).first()).toBeVisible();
  }
  await p.goto(origin+'/gestionale/moduli/piscine?q='+encodeURIComponent('capri mare'));
  await expect(p.getByRole('table').getByText('Piscina Máré QA',{exact:true})).toBeVisible();
  const csv=await p.request.get(origin+'/gestionale/esporta/piscine?ambito=filtrato&q='+encodeURIComponent('capri mare'));
  assert.equal(csv.status(),200);assert.ok((await csv.text()).includes(pool));
  await p.goto(origin+'/gestionale/moduli/piscine?q=zzzz-impossibile');
  await expect(p.getByText('Piscina Máré QA',{exact:true})).toHaveCount(0);
  await p.goto(origin+'/gestionale/programmi-didattici?q='+encodeURIComponent('capri mare')+'&tipo=Teoria');
  await expect(p.getByText('Tecnica Máré',{exact:true})).toBeVisible();
  await p.goto(origin+'/gestionale/moduli/contabilita?q='+encodeURIComponent('ricerca mare'));
  await expect(p.getByRole('table').getByText('Quota Máré ricerca',{exact:true})).toBeVisible();
  const financeCsv=await p.request.get(origin+'/gestionale/esporta/contabilita?q='+encodeURIComponent('ricerca mare'));
  assert.equal(financeCsv.status(),200);assert.ok((await financeCsv.text()).includes(movement));
  await p.goto(origin+'/gestionale/corsi?q='+encodeURIComponent('mare edizione'));
  await expect(p.locator('a[href="/gestionale/corsi/'+edition+'"]').first()).toBeVisible();
  console.log('PASS '+name+' ricerche residue: contabilità e CSV, edizioni accentate');
  console.log('PASS '+name+' moduli generici: anagrafiche, campi multipli, CSV, archivio didattico, esito vuoto');
  await p.goto(origin+'/gestionale/richieste?q='+encodeURIComponent("eva d'angelo")+'&filtro=in_verifica');
  await expect(p.locator('a[href="/gestionale/richieste/'+request+'"]').first()).toBeVisible();
  await p.goto(origin+'/gestionale/richieste?q='+encodeURIComponent('#'+request.slice(0,8)));
  await expect(p.locator('a[href="/gestionale/richieste/'+request+'"]').first()).toBeVisible();
  await p.goto(origin+'/gestionale/richieste?q='+encodeURIComponent("eva d'angelo")+'&filtro=respinta');
  await expect(p.locator('a[href="/gestionale/richieste/'+request+'"]')).toHaveCount(0);
  console.log('PASS '+name+' domande: nominativo, riferimento e filtro stato');
  await p.getByRole('button',{name:'Ricerca globale'}).click();
  let dialog=p.getByRole('dialog',{name:'Cerca nel gestionale'}),input=dialog.getByRole('searchbox');
  await input.fill("eva d'angelo");await expect(dialog.locator('a[href="/gestionale/soci/'+staff.person+'"]')).toBeVisible();
  await input.fill('sr-glob-123');await expect(dialog.locator('a[href="/gestionale/attrezzature/'+equipment+'"]')).toBeVisible();
  await input.fill('mare');await expect(dialog.locator('a[href="/gestionale/attrezzature/'+equipment+'"]')).toBeVisible();
  await input.fill('globprivqa');await expect(dialog.getByRole('status')).toContainText('Nessun risultato accessibile');
  await expect(dialog.locator('a[href="/documenti/'+privateDoc+'"]')).toHaveCount(0);
  await a.ctx.close();
  const b=await login(member),m=b.page;
  await m.goto(origin+'/area-personale');
  await m.getByRole('button',{name:'Ricerca globale'}).click();
  dialog=m.getByRole('dialog',{name:'Cerca nel gestionale'});await dialog.getByRole('searchbox').fill('globprivqa');
  await expect(dialog.getByRole('status')).toContainText('Nessun risultato accessibile');
  await expect(dialog.locator('a[href="/documenti/'+privateDoc+'"]')).toHaveCount(0);
  await expect(dialog.locator('a[href="/gestionale/attrezzature/'+equipment+'"]')).toHaveCount(0);
  console.log('PASS '+name+' globale: accenti, matricola, esclusione documenti privati e dati staff');
  await b.ctx.close();await engine.close();engine=null;
 }
 assert.deepEqual(await val("select jsonb_build_object('request',(select to_jsonb(r) from richieste r where id=$1),'pool',(select to_jsonb(p) from piscine p where id=$2),'equipment',(select to_jsonb(a) from attrezzature a where id=$3))",[request,pool,equipment]),before);
 console.log('PASS fixture unchanged by search');
}finally{await engine?.close();await db.end();}
