import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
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
const db=new Client({connectionString:dbUrl.href});await db.connect();
async function account(role,confirmed=true){
 const email='access-qa-'+randomUUID()+'@example.invalid',password=randomBytes(24).toString('hex');
 const result=await admin.auth.admin.createUser({email,password,email_confirm:confirmed});
 assert.ok(!result.error,'synthetic account creation failed');
 const id=result.data.user.id,person=randomUUID(),notification=randomUUID(),marker='AUTH-QA '+randomUUID();
 await db.query('delete from ruoli_utente where utente_id=$1',[id]);
 if(role)await db.query('insert into ruoli_utente(utente_id,ruolo) values($1,$2)',[id,role]);
 await db.query("insert into persone(id,nome,cognome) values($1,'Collaudo','Accesso')",[person]);
 await db.query("insert into collegamenti_persone values($1,$2,'titolare')",[id,person]);
 await db.query("insert into notifiche(id,utente_id,tipo,riferimento,titolo,messaggio) values($1,$2,'collaudo',$3,$4,'Sintetico')",[notification,id,randomUUID(),marker]);
 return {id,email,password,person,notification,marker};
}
const browser=await chromium.launch();
const failures=[];
async function scenario(id,fn){try{await fn();console.log('PASS '+id);}catch(error){failures.push(id);console.log('FAIL '+id,error.name,String(error.message).includes('Timeout')?'timeout':'assertion-or-operation');}}
async function login(account){
 const context=await browser.newContext({baseURL:app.href});
 const page=await context.newPage();await page.goto('/accedi');
 await page.locator('input[name=email]').first().fill(account.email);
 await page.locator('input[name=password]').fill(account.password);
 await page.getByRole('button',{name:'Accedi',exact:true}).click();
 await page.waitForURL(u=>!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});
 return {context,page};
}
const denied=async page=>{const r=await page.request.get('/notifiche',{maxRedirects:0});assert.ok([301,302,303,307,308].includes(r.status()),'reserved route must deny access');};
try{
 const member=await account('socio'),other=await account('socio'),staff=await account('segreteria'),unverified=await account('socio',false);
 await scenario('AUTH-017 unverified account denied',async()=>{
  const r=await publicClient().auth.signInWithPassword({email:unverified.email,password:unverified.password});
  assert.equal(r.error?.code,'email_not_confirmed');assert.equal(r.data.session,null);
 });
 await scenario('AUTH-018 cross-account isolation and forbidden role',async()=>{
  const client=publicClient(),loginResult=await client.auth.signInWithPassword({email:member.email,password:member.password});
  assert.ok(!loginResult.error&&loginResult.data.session);
  for(const [table,id,own] of [['persone',member.person,true],['persone',other.person,false],['notifiche',member.notification,true],['notifiche',other.notification,false]]){
   const q=await client.from(table).select('id').eq('id',id);assert.ok(!q.error);assert.equal(q.data.length,own?1:0);
  }
  const {context,page}=await login(member);
  try{await page.goto('/notifiche');await expect(page.getByText(member.marker,{exact:true})).toBeVisible();await expect(page.getByText(other.marker,{exact:true})).toHaveCount(0);await page.goto('/gestionale');await expect(page).toHaveURL(u=>u.searchParams.get('msg')==='permessi');}finally{await context.close();}
 });
 await scenario('AUTH-019 disabled account with existing session and reactivation',async()=>{
  const client=publicClient(),r=await client.auth.signInWithPassword({email:member.email,password:member.password});assert.ok(!r.error&&r.data.session);
  const {context,page}=await login(member);
  try{
   assert.equal((await page.request.get('/notifiche',{maxRedirects:0})).status(),200);
   assert.ok(!(await admin.auth.admin.updateUserById(member.id,{ban_duration:'1h'})).error);
   const disabled=await client.rpc('account_corrente_abilitato');assert.ok(disabled.error||disabled.data===false);
   const own=await client.from('notifiche').select('id').eq('id',member.notification);assert.ok(own.error||own.data.length===0);
   await denied(page);
   const newLogin=await publicClient().auth.signInWithPassword({email:member.email,password:member.password});assert.ok(newLogin.error&&!newLogin.data.session);
   assert.ok(!(await admin.auth.admin.updateUserById(member.id,{ban_duration:'none'})).error);
  }finally{await context.close();}
  const fresh=await login(member);try{assert.equal((await fresh.page.request.get('/notifiche',{maxRedirects:0})).status(),200);}finally{await fresh.context.close();}
 });
 await scenario('AUTH-020 staff permission revoked during session',async()=>{
  const {context,page}=await login(staff);
  try{
   await page.goto('/gestionale');await expect(page).toHaveURL(u=>u.pathname==='/gestionale');
   await db.query("delete from ruoli_utente where utente_id=$1 and ruolo='segreteria'",[staff.id]);
   await page.goto('/gestionale');await expect(page).toHaveURL(u=>u.searchParams.get('msg')==='permessi');
   assert.equal((await page.request.get('/notifiche',{maxRedirects:0})).status(),200);
  }finally{await context.close();}
 });
}finally{await browser.close();await db.end();}
assert.deepEqual(failures,[],'authorization scenario failures');
