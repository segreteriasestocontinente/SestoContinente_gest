// Secondary search cases only; no production endpoint or credentials.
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
 const staff=await account('amministratore','Éva','D’Angelo'),member=await account('socio','Mario','Ricerca'),other=await account('socio','Anna','Riservata');
 const date=await val('select (current_date+10)::text');
 const event=await ok(staff.client.rpc('area_soci_salva_evento',{p_id:null,p_titolo:'Escursione Máré',p_destinazione:'Capri',p_descrizione:'Evento ricerca sintetico',p_dal:date,p_al:date,p_costo:0,p_posti:10,p_stato:'aperto'}));
 async function doc(owner,nome){
  const id=randomUUID();
  await ok(admin.from('documenti').insert({id,nome,categoria:'Materiale didattico',ambito:'personale',visibilita:'proprietario',utente_id:owner.id,persona_id:owner.person,percorso_storage:owner.id+'/qa/'+id+'.pdf',mime:'application/pdf',dimensione_bytes:64,caricato_da:owner.id}));
  return id;
 }
 const ownDoc=await doc(member,'Guida Máré'),otherDoc=await doc(other,'Guida Máré riservata');
 const before=await val("select jsonb_build_object('event',(select to_jsonb(e) from eventi_soci e where id=$1),'docs',(select jsonb_agg(to_jsonb(d) order by id) from documenti d where id=any($2::uuid[])))",[event,[ownDoc,otherDoc]]);
 for(const [name,browser,config] of [['desktop',chromium,{viewport:{width:1440,height:1000}}],['iPad',webkit,devices['iPad (gen 7)']],['iPhone',webkit,devices['iPhone 13']]]){
  engine=await browser.launch();
  async function login(account){
   const ctx=await engine.newContext(config),page=await ctx.newPage();
   await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(account.email);await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:'Accedi',exact:true}).click();
   await page.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});return {ctx,page};
  }
  const a=await login(staff),p=a.page;
  await p.goto(origin+'/gestionale/utenti?q='+encodeURIComponent("eva d'angelo")+'&ruolo=amministratore&collegato=si');
  await expect(p.getByText(staff.email,{exact:true})).toBeVisible();
  await expect(p.getByText(member.email,{exact:true})).toHaveCount(0);
  await p.goto(origin+'/gestionale/utenti?q='+encodeURIComponent(staff.email));await expect(p.getByText(staff.email,{exact:true})).toBeVisible();
  console.log('PASS '+name+' utenti: nome invertito, accenti, email, ruolo');
  await p.goto(origin+'/gestione-eventi?q='+encodeURIComponent('capri mare')+'&stato=aperto');
  await expect(p.locator('#evento-'+event)).toBeVisible();
  await p.goto(origin+'/gestione-eventi?q='+encodeURIComponent('capri mare')+'&stato=chiuso');await expect(p.locator('#evento-'+event)).toHaveCount(0);
  console.log('PASS '+name+' eventi: titolo e destinazione, stato combinato');
  await a.ctx.close();
  const b=await login(member),m=b.page;
  await m.goto(origin+'/documenti?q='+encodeURIComponent('didattico mare')+'&ambito=personale');
  await expect(m.locator('a[href="/documenti/'+ownDoc+'"]')).toBeVisible();
  await expect(m.locator('a[href="/documenti/'+otherDoc+'"]')).toHaveCount(0);
  await m.goto(origin+'/documenti?q=zzzz-impossibile');await expect(m.locator('a[href="/documenti/'+ownDoc+'"]')).toHaveCount(0);
  console.log('PASS '+name+' documenti: categoria e nome, RLS proprietario, nessun risultato');
  await b.ctx.close();await engine.close();engine=null;
 }
 assert.deepEqual(await val("select jsonb_build_object('event',(select to_jsonb(e) from eventi_soci e where id=$1),'docs',(select jsonb_agg(to_jsonb(d) order by id) from documenti d where id=any($2::uuid[])))",[event,[ownDoc,otherDoc]]),before);
 console.log('PASS fixture unchanged by search');
}finally{await engine?.close();await db.end();}
