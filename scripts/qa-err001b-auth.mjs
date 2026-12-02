import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {chromium,webkit,expect} from '@playwright/test';
const e=process.env,origin='http://127.0.0.1:3314',url=new URL(e.NEXT_PUBLIC_SUPABASE_URL);
assert.equal(e.QA_ISOLATED_ENV,'true');
assert.equal(e.MEMBER_QA_LOCAL_ONLY,'1');
assert.equal(e.SC_STRUCTURAL_RPC+'/'+e.SC_STRUCTURAL_RPC_RELEASE,'false/false');
assert.ok(['localhost','127.0.0.1'].includes(url.hostname)&&url.port==='54321');
assert.equal(e.NEXT_PUBLIC_SITE_URL,origin);
assert.equal(e.SESTO_TEST_MODE,'false');
assert.equal(e.EMAIL_AUTOMATIC_NOTIFICATIONS,'false');
const service=createClient(url.href,e.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const ok=async p=>{const r=await p;if(r.error)throw Error('Local QA operation: '+(r.error.code??r.error.name));return r.data;};
for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
 const email='statuto-qa-'+randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID();
 const {user}=await ok(service.auth.admin.createUser({email,password,email_confirm:true}));
 const browser=await engine.launch(),context=await browser.newContext({viewport:{width:1280,height:900}}),page=await context.newPage();
 try{
  await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(email);await page.locator('input[name=password]').fill(password);
  await page.getByRole('button',{name:'Accedi',exact:true}).click();
  await expect(page).toHaveURL(origin+'/richiesta/nuova',{timeout:30000});
  const statute=page.locator('input[name=flag_statuto]'),privacy=page.locator('input[name=flag_privacy]');
  await expect(statute).not.toBeChecked();await expect(privacy).not.toBeChecked();
  const view=page.getByRole('link',{name:'Statuto associativo',exact:true}),download=page.getByRole('link',{name:'Scarica lo Statuto (PDF)',exact:true});
  await expect(view).toHaveAttribute('href',e.NEXT_PUBLIC_STATUTO_URL);
  await expect(download).toHaveAttribute('href','/statuto/download?versione=2024');
  await expect(page.locator('.sc-marine-applicant-shell.sc-marine-preview')).toBeVisible();
  for(const size of [{width:320,height:568},{width:390,height:844},{width:768,height:1024},{width:1280,height:900}]){
   await page.setViewportSize(size);await expect(view).toBeVisible();await expect(download).toBeVisible();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'applicant overflow');
  }
  const doc=await context.request.get(origin+'/statuto/download?versione=2024');assert.equal(doc.status(),200);
  assert.equal(createHash('sha256').update(await doc.body()).digest('hex'),e.STATUTO_SHA256);
  assert.equal((await context.request.get(origin+'/statuto/download?versione=old')).status(),503);
  const fields={nome:'Collaudo',cognome:'Richiedente',data_nascita:'2000-01-01',luogo_nascita:'Modena',provincia_nascita:'MO',stato_nascita:'Italia',indirizzo:'Via sintetica 1',cap:'41100',comune:'Modena',telefono:'0000000000'};
  for(const [key,value] of Object.entries(fields))await page.locator('input[name='+key+']').fill(value);
  await statute.check();await privacy.check();
  const saved=async()=>await ok(service.from('richieste').select('id,stato,flag_statuto,flag_privacy,versione_statuto,versione_privacy,immagini_scelta').eq('utente_id',user.id).maybeSingle());
  const hidden=page.locator('input[name=statuto_versione_vista]');
  // Simulate a stale client payload, without removing mandatory controls.
  await hidden.evaluate(el=>{el.value='obsolete-qa';});
  await page.getByRole('button',{name:'Salva bozza'}).click();
  await expect(page.locator('#sc-application-feedback')).toContainText('I documenti sono stati aggiornati');
  assert.equal(await saved(),null,'stale version must not write');
  await hidden.evaluate(el=>{el.value='2024';});
  await page.getByRole('button',{name:'Salva bozza'}).click();
  await expect(page).toHaveURL(/msg=salvata/);
  const first=await saved();assert.ok(first);assert.equal(first.versione_statuto,'2024');assert.equal(first.versione_privacy,'synthetic-qa');assert.equal(first.flag_statuto,true);assert.equal(first.flag_privacy,true);
  // A synthetic previously accepted version must remain persisted until a fresh explicit confirmation.
  await ok(service.from('richieste').update({versione_statuto:'obsolete-qa'}).eq('id',first.id));
  await page.goto(origin+'/richiesta/nuova');
  await expect(statute).not.toBeChecked();await expect(privacy).toBeChecked();
  assert.equal((await saved()).versione_statuto,'obsolete-qa');
  await statute.check();await page.getByRole('button',{name:'Salva bozza'}).click();
  await expect(page).toHaveURL(/msg=salvata/);
  const renewed=await saved();assert.equal(renewed.id,first.id);assert.equal(renewed.versione_statuto,'2024');
  assert.equal(renewed.flag_privacy,true);assert.equal(renewed.immagini_scelta,false);
  console.log('PASS ERR-001B authenticated '+name+' document links, real hash, responsive, stale version rejection, explicit reconfirmation and same draft');
 }finally{await context.close();await browser.close();}
}
