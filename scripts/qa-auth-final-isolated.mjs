import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createClient} from '@supabase/supabase-js';
import {Client} from 'pg';
import {chromium,expect} from '@playwright/test';
const env=process.env,api=new URL(env.NEXT_PUBLIC_SUPABASE_URL),app=new URL(env.NEXT_PUBLIC_SITE_URL),dbUrl=new URL(env.QA_DB_URL);
for(const [url,port] of [[api,'54321'],[app,'3314'],[dbUrl,'54322']])assert.ok(['localhost','127.0.0.1'].includes(url.hostname)&&url.port===port);
assert.equal(env.QA_ISOLATED_ENV,'true');
assert.equal(env.SESTO_TEST_MODE,'true');
assert.equal(env.SC_STRUCTURAL_RPC+'/'+env.SC_STRUCTURAL_RPC_RELEASE,'false/false');
const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false};
const admin=createClient(api.href,env.SUPABASE_SERVICE_ROLE_KEY,{auth});
const publicClient=()=>createClient(api.href,env.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth});
const fixture=join(env.QA_WORK_DIR,'rollback-fixture.json'),state=join(env.QA_WORK_DIR,'rollback-state.json');
const db=new Client({connectionString:dbUrl.href});await db.connect();
const mode=process.argv[2];assert.ok(['candidate','rollback','limits'].includes(mode));
let stage=mode;
try{
 if(mode==='limits'){
  // Bounded functional load test, exclusively local, one synthetic account,
  // always the same known correct credential. No password guessing.
  const a=JSON.parse(await readFile(fixture,'utf8'));
  let throttled=false,accepted=0;
  for(let i=0;i<32;i++){
   const r=await publicClient().auth.signInWithPassword({email:a.email,password:a.password});
   if(r.error?.status===429){throttled=true;break;}
   assert.ok(!r.error&&r.data.user?.id===a.id,'unexpected local auth result');
   accepted++;
  }
  console.log('AUTH-021 local known-credential requests accepted='+accepted+' throttling_observed='+throttled);
  if(!throttled)console.log('AUTH-021 UNCONFIRMED: no HTTP 429 within bounded local test');
  else console.log('PASS AUTH-021 local provider returned HTTP 429');
 }else{
  const browser=await chromium.launch();
  try{
   let a;
   if(mode==='candidate'){
    const email='rollback-'+randomUUID()+'@example.invalid',password=randomBytes(24).toString('hex');
    const created=await admin.auth.admin.createUser({email,password,email_confirm:true});assert.ok(!created.error);
    const id=created.data.user.id,person=randomUUID(),notification=randomUUID(),marker='AUTH-QA '+randomUUID();
    await db.query('delete from ruoli_utente where utente_id=$1',[id]);
    await db.query("insert into ruoli_utente(utente_id,ruolo) values($1,'socio')",[id]);
    await db.query("insert into persone(id,nome,cognome) values($1,'Collaudo','Rollback')",[person]);
    await db.query("insert into collegamenti_persone values($1,$2,'titolare')",[id,person]);
    await db.query("insert into notifiche(id,utente_id,tipo,riferimento,titolo,messaggio) values($1,$2,'collaudo',$3,$4,'Sintetico')",[notification,id,randomUUID(),marker]);
    a={email,password,id,person,notification,marker};
    await writeFile(fixture,JSON.stringify(a),{mode:0o600});
   }else a=JSON.parse(await readFile(fixture,'utf8'));
   const login=async page=>{
    await page.goto('/accedi');await page.locator('input[name=email]').first().fill(a.email);
    await page.locator('input[name=password]').fill(a.password);
    await page.getByRole('button',{name:'Accedi',exact:true}).click();
    await page.waitForURL(u=>!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});
   };
   const show=async page=>{await page.goto('/notifiche');await expect(page.getByText(a.marker,{exact:true})).toBeVisible();};
   if(mode==='candidate'){
    const context=await browser.newContext({baseURL:app.href});
    try{
     const page=await context.newPage();await login(page);await show(page);
     await writeFile(state,JSON.stringify(await context.storageState()),{mode:0o600});
     console.log('PASS AUTH-022 candidate session and synthetic data before rollback');
    }finally{await context.close();}
   }else{
    const context=await browser.newContext({baseURL:app.href,storageState:state});
    try{
     const page=await context.newPage();await show(page);
     console.log('PASS AUTH-023 existing candidate session survives application rollback');
     await page.getByRole('button',{name:'Esci dal gestionale',exact:true}).click();
     await expect(page).toHaveURL(u=>u.pathname==='/accedi'&&u.searchParams.get('msg')==='uscita');
     const denied=await page.request.get('/notifiche',{maxRedirects:0});
     assert.ok([301,302,303,307,308].includes(denied.status()));
     await login(page);await show(page);
     const check=await db.query('select count(*)::int as n from notifiche where id=$1 and utente_id=$2 and titolo=$3',[a.notification,a.id,a.marker]);
     assert.equal(check.rows[0].n,1);
     console.log('PASS AUTH-024 rollback login/logout and unchanged synthetic data');
    }finally{await context.close();}
   }
  }finally{await browser.close();}
 }
}catch(e){console.error('FAIL AUTH final scenario',stage,e.name);process.exitCode=1;}
finally{await db.end();}
