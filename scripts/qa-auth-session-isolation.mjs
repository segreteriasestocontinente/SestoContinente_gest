import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {Client} from 'pg';
import {webkit,expect} from '@playwright/test';
const env=process.env, api=new URL(env.NEXT_PUBLIC_SUPABASE_URL), dbUrl=new URL(env.QA_DB_URL), app=new URL(env.NEXT_PUBLIC_SITE_URL);
for(const [url,port] of [[api,'54321'],[dbUrl,'54322'],[app,'3314']])assert.ok(['localhost','127.0.0.1'].includes(url.hostname)&&url.port===port);
assert.equal(env.QA_ISOLATED_ENV,'true');
assert.equal(env.SC_STRUCTURAL_RPC+'/'+env.SC_STRUCTURAL_RPC_RELEASE,'false/false');
const admin=createClient(api.href,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const db=new Client({connectionString:dbUrl.href});await db.connect();
const accounts=[];
try{
 for(const role of ['amministratore','segreteria','socio','istruttore','consigliere_cda','tutore',null]){
  const label=role??'richiedente',email='auth-qa-'+randomUUID()+'@example.invalid',password=randomBytes(24).toString('hex');
  const result=await admin.auth.admin.createUser({email,password,email_confirm:true});
  assert.ok(!result.error,'local synthetic user creation failed');
  const id=result.data.user.id, marker='AUTH-QA '+randomUUID();
  await db.query('delete from ruoli_utente where utente_id=$1',[id]);
  if(role){
   const person=randomUUID();
   await db.query('insert into ruoli_utente(utente_id,ruolo) values($1,$2)',[id,role]);
   await db.query("insert into persone(id,nome,cognome) values($1,'Collaudo',$2)",[person,label]);
   await db.query("insert into collegamenti_persone values($1,$2,'titolare')",[id,person]);
  }
  await db.query("insert into notifiche(utente_id,tipo,riferimento,titolo,messaggio) values($1,'collaudo',$2,$3,'Sintetico')",[id,randomUUID(),marker]);
  accounts.push({label,email,password,marker});
 }
}finally{await db.end();}
const failures=[];
for(const [engine,type] of [['webkit',webkit]]){
 const browser=await type.launch();
 try{
  for(const [index,a] of accounts.entries()){
   const b=accounts[(index+1)%accounts.length];
   const context=await browser.newContext({baseURL:app.href,viewport:{width:engine==='webkit'?390:1440,height:900}});
   let stage='initial';
   try{
    const page=await context.newPage();
    const login=async(account,{navigate=true}={})=>{
     const phase=stage;
     if(navigate){stage=phase+':goto';await page.goto('/accedi');}
     stage=phase+':ready';
     await expect(page).toHaveURL(u=>u.pathname==='/accedi');
     await expect(page.getByRole('button',{name:'Accedi',exact:true})).toBeEnabled();
     stage=phase+':fill-email';await page.locator('input[name=email]').first().fill(account.email);
     stage=phase+':fill-password';await page.locator('input[name=password]').fill(account.password);
     stage=phase+':submit';await page.getByRole('button',{name:'Accedi',exact:true}).click();
     stage=phase+':routing';await page.waitForURL(u=>!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});
     stage=phase+':notifications';await page.goto('/notifiche');
     await expect(page.getByText(account.marker,{exact:true})).toBeVisible();
    };
    stage='login-a';await login(a);
    stage='second-tab';const second=await context.newPage();await second.goto('/notifiche');
    await expect(second.getByText(a.marker,{exact:true})).toBeVisible();
    stage='logout';await page.bringToFront();
    await page.getByRole('button',{name:'Esci dal gestionale',exact:true}).click();
    await expect(page).toHaveURL(u=>u.pathname==='/accedi'&&u.searchParams.get('msg')==='uscita');
    const denied=await page.request.get('/notifiche',{maxRedirects:0});
    assert.ok([301,302,303,307,308].includes(denied.status()),'server logout not enforced');
    stage='automatic-tab-invalidation';await second.bringToFront();
    await expect(second.getByText(a.marker,{exact:true})).toHaveCount(0,{timeout:10000});
    await expect(second).toHaveURL(u=>u.pathname==='/accedi');
    console.log('PASS automatic tab invalidation:',engine,a.label);
    stage='second-tab-reload';await second.reload();
    await expect(second).toHaveURL(u=>u.pathname==='/accedi');
    stage='history';await page.bringToFront();
    await page.goBack();
    await expect(page.getByText(a.marker,{exact:true})).toHaveCount(0,{timeout:10000});
    // A pageshow-triggered revalidation can still be navigating after the old
    // notification disappears. Require the actual server redirect before
    // submitting the next login; do not race it with a second goto.
    stage='history-redirect';await expect(page).toHaveURL(u=>u.pathname==='/accedi',{timeout:15000});
    stage='login-b';await login(b,{navigate:false});
    await expect(page.getByText(a.marker,{exact:true})).toHaveCount(0);
    stage='second-tab-account-b';await second.reload();
    await second.goto('/notifiche');
    await expect(second.getByText(b.marker,{exact:true})).toBeVisible();
    await expect(second.getByText(a.marker,{exact:true})).toHaveCount(0);
    console.log('PASS logout/history/account switch:',engine,a.label);
   }catch(error){failures.push(engine+' '+a.label);const message=String(error?.message??'');
    const category=/interrupted|cancelled|aborted|navigation.*another/i.test(message)?'navigation-interrupted':/timeout|timed out/i.test(message)?'timeout':/detached/i.test(message)?'detached-element':/assert|expect/i.test(message)?'assertion':'other';
    console.log('FAIL browser scenario:',engine,a.label,stage,error.name,category);}
   finally{await context.close();}
  }
 }finally{await browser.close();}
}
assert.deepEqual(failures,[],'browser scenario failures');
