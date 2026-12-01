import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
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
async function account(){
 const email='recovery-'+randomUUID()+'@example.invalid',password=randomBytes(24).toString('hex');
 const result=await admin.auth.admin.createUser({email,password,email_confirm:true});
 assert.ok(!result.error,'synthetic account creation failed');
 return {id:result.data.user.id,email,password};
}
async function linkFor(email){
 for(let attempt=0;attempt<40;attempt++){
  const list=await fetch('http://127.0.0.1:54324/api/v1/messages');
  assert.ok(list.ok,'mail sink unavailable');
  const data=await list.json();
  for(const m of data.messages??[]){
   if(!m.To?.some(t=>t.Address.toLowerCase()===email))continue;
   const res=await fetch('http://127.0.0.1:54324/api/v1/message/'+encodeURIComponent(m.ID));
   assert.ok(res.ok);
   const full=await res.json();
   for(const match of (full.HTML??'').matchAll(/href=["']([^"']+)["']/gi)){
    let url;try{url=new URL(match[1].replaceAll('&amp;','&'));}catch{continue;}
    if(!['127.0.0.1','localhost'].includes(url.hostname)||url.port!=='54321'||url.pathname!=='/auth/v1/verify'||url.searchParams.get('type')!=='recovery')continue;
    assert.equal(new URL(url.searchParams.get('redirect_to')).origin,app.origin);
    return url.href;
   }
  }
  await delay(500);
 }
 throw Error('local recovery mail absent');
}
const browser=await chromium.launch();
let stage='initial';
try{
 const valid=await account(),expired=await account(),limited=await account();
 const context=await browser.newContext({baseURL:app.href});
 const page=await context.newPage();
 async function requestRecovery(p,a){
  await p.goto('/accedi?recupero=1');
  const form=p.locator('details').filter({hasText:'Password dimenticata?'});
  await form.locator('input[name=email]').fill(a.email);
  await form.getByRole('button',{name:'Invia link di recupero'}).click();
  await expect(form.getByText('Se l’account esiste e l’invio va a buon fine',{exact:false})).toBeVisible();
  return linkFor(a.email);
 }
 async function denied(p){
  const res=await p.request.get('/notifiche',{maxRedirects:0});
  assert.ok([301,302,303,307,308].includes(res.status()),'protected route must deny expired/reused link');
  await p.goto('/nuova-password');
  await expect(p).toHaveURL(u=>u.pathname==='/accedi');
 }
 stage='email-recovery';
 const validLink=await requestRecovery(page,valid);
 await page.goto(validLink);
 await expect(page).toHaveURL(u=>u.pathname==='/nuova-password',{timeout:15000});
 const nextPassword=randomBytes(24).toString('hex');
 await page.locator('input[name=password]').fill(nextPassword);
 await page.locator('input[name=confirm]').fill(nextPassword);
 await page.getByRole('button',{name:'Salva password'}).click();
 await page.waitForURL(u=>!['/nuova-password','/smista','/accedi','/'].includes(u.pathname),{timeout:30000});
 await page.getByRole('button',{name:'Esci dal gestionale',exact:true}).click();
 await expect(page).toHaveURL(u=>u.pathname==='/accedi'&&u.searchParams.get('msg')==='uscita');
 const old=await publicClient().auth.signInWithPassword({email:valid.email,password:valid.password});
 assert.equal(old.error?.code,'invalid_credentials');
 const current=await publicClient().auth.signInWithPassword({email:valid.email,password:nextPassword});
 assert.ok(!current.error&&current.data.user?.id===valid.id);
 console.log('PASS AUTH-013 real recovery email and password replacement');
 stage='reused-link';
 await page.goto(validLink).catch(()=>{});
 await denied(page);
 console.log('PASS AUTH-014 consumed link cannot establish a session');
 await context.close();
 stage='expired-link';
 const other=await browser.newContext({baseURL:app.href});
 const second=await other.newPage();
 const expiredLink=await requestRecovery(second,expired);
 // Age only the synthetic recovery timestamp in the disposable local DB.
 const db=new Client({connectionString:dbUrl.href});await db.connect();
 try{const update=await db.query("update auth.users set recovery_sent_at=now()-interval '2 days' where id=$1 and recovery_token is not null and recovery_token<>''",[expired.id]);assert.equal(update.rowCount,1);}finally{await db.end();}
 await second.goto(expiredLink).catch(()=>{});
 await denied(second);
 await other.close();
 console.log('PASS AUTH-015 expired link cannot establish a session');
 stage='recovery-rate-limit';
 const client=publicClient();
 const first=await client.auth.resetPasswordForEmail(limited.email,{redirectTo:app.origin+'/auth/callback?next=%2Fnuova-password'});
 assert.ok(!first.error,'first synthetic recovery rejected');
 const duplicate=await client.auth.resetPasswordForEmail(limited.email,{redirectTo:app.origin+'/auth/callback?next=%2Fnuova-password'});
 assert.equal(duplicate.error?.status,429,'local recovery cooldown must reject duplicate');
 console.log('PASS AUTH-016 local recovery cooldown returns HTTP 429');
}catch(error){console.error('FAIL recovery scenario:',stage,error.name);process.exitCode=1;}
finally{await browser.close();}
