// SEMPL001 focused local synthetic tests, no benchmark or production access.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createClient} from '@supabase/supabase-js';
import {chromium,webkit,expect} from '@playwright/test';
import pg from 'pg';
const e=process.env, url=new URL(e.NEXT_PUBLIC_SUPABASE_URL), dburl=new URL(e.QA_DB_URL);
assert.equal(e.QA_ISOLATED_ENV,'true');assert.equal(e.MEMBER_QA_LOCAL_ONLY,'1');
assert.equal(e.SC_STRUCTURAL_RPC+'/'+e.SC_STRUCTURAL_RPC_RELEASE,'false/false');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname)&&url.port==='54321'&&['127.0.0.1','localhost'].includes(dburl.hostname)&&dburl.port==='54322');
const db=new pg.Client({connectionString:dburl.href});await db.connect();
const f=JSON.parse(await readFile(join(e.QA_WORK_DIR,'sempl008-fixture.json'),'utf8'));
const client=key=>createClient(url.href,key,{auth:{persistSession:false,autoRefreshToken:false}});
const ok=async p=>{const r=await p;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data;};
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const service=client(e.SUPABASE_SERVICE_ROLE_KEY);
async function login(account){const api=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);await ok(api.auth.signInWithPassword({email:account.email,password:account.password}));return api;}
const origin='http://127.0.0.1:3314',route='/gestionale/moduli/anagrafiche?nuovo=1';
async function snapshot(){
 const body=await val("select jsonb_build_object('adesione',(select to_jsonb(a)-'revisione_sempl' from public.adesioni a where a.id=$1),'tesseramenti',(select jsonb_agg(to_jsonb(t) order by t.id) from public.tesseramenti t where t.adesione_id=$1),'quote',(select jsonb_agg(to_jsonb(q) order by q.id) from public.quote_associative q where q.persona_id=$2 and q.stagione_id=$3),'pagamenti',(select jsonb_agg(to_jsonb(p) order by p.id) from public.pagamenti p where p.persona_id=$2),'iscrizioni',(select jsonb_agg(to_jsonb(i) order by i.id) from public.iscrizioni_corsi i where i.persona_id=$2),'documenti',(select jsonb_agg(to_jsonb(d) order by d.id) from public.documenti d where d.persona_id=$2))",[f.linked,f.accounts.socio.person,f.season]);
 const blob=await ok(service.storage.from('sesto-documenti').download(f.docPath));return {body,hash:createHash('sha256').update(Buffer.from(await blob.arrayBuffer())).digest('hex')};
}
async function browserSession(engine,viewport,role){
 const browser=await engine.launch(),page=await browser.newPage({viewport});
 try{await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(f.accounts[role].email);await page.locator('input[name=password]').fill(f.accounts[role].password);await page.getByRole('button',{name:'Accedi',exact:true}).click();await page.waitForURL(u=>u.origin===origin&&!['/accedi','/smista','/'].includes(u.pathname));return {browser,page};}
 catch(err){await browser.close();throw err;}
}
try{
 assert.deepEqual(await snapshot(),f.before);
 const staff=await login(f.accounts.segreteria),admin=await login(f.accounts.amministratore),instructor=await login(f.accounts.istruttore),member=await login(f.accounts.socio),anon=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
 const id=randomUUID(),row={id,nome:'QA SEMPL001',cognome:randomUUID(),data_nascita:'1991-04-03'};
 for(const api of [instructor,member,anon])assert.ok((await api.from('persone').insert(row)).error,'unauthorized insert');
 assert.equal(await val('select count(*)::int from public.persone where id=$1',[id]),0);
 const attempts=await Promise.all([staff.from('persone').insert(row).select('id').single(),staff.from('persone').insert(row).select('id').single()]);
 assert.equal(attempts.filter(x=>!x.error).length,1);assert.equal(attempts.find(x=>!x.error).data.id,id);
 assert.equal(await val('select count(*)::int from public.persone where id=$1',[id]),1);
 const duplicate=await admin.from('persone').insert({...row,id:randomUUID()}).select('id').single();assert.ok(duplicate.error,'existing incomplete identity guard must reject duplicate with a different request id');
 assert.equal(await val('select count(*)::int from public.adesioni where persona_id=$1',[id]),0);
 console.log('PASS SEMPL001 direct ACL, duplicate request ID, existing cross-request identity guard and no incidental membership');
 for(const [engine,viewport,role,tab] of [[chromium,{width:1440,height:1000},'segreteria','anagrafica'],[webkit,{width:390,height:844},'segreteria','adesioni'],[webkit,{width:834,height:1112},'amministratore','anagrafica']]){
  const {browser,page}=await browserSession(engine,viewport,role);
  const name='QA SEMPL001',surname='Persona '+randomUUID().slice(0,12);
  try{
   await page.goto(origin+route);
   await expect(page.getByRole('heading',{name:'Nuova anagrafica',exact:true})).toBeVisible();
   assert.equal(await page.locator('table').count(),0,'archive table should not render in dedicated creation page');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'horizontal overflow');
   await page.locator('input[name=nome]').fill(name);await page.locator('input[name=cognome]').fill(surname);await page.locator('input[name=data_nascita]').fill('1992-03-04');
   await page.locator('input[name=destinazione_anagrafica][value='+tab+']').check();
   // Two submit events in the same tick exercise the synchronous busy guard.
   await page.getByRole('button',{name:'Salva anagrafica',exact:true}).evaluate(button=>{const form=button.form;form.requestSubmit(button);form.requestSubmit(button);});
   await page.waitForURL(u=>/^\/gestionale\/soci\/[0-9a-f-]+$/.test(u.pathname)&&u.searchParams.get('tab')===tab,{timeout:30000});
   const persisted=await val("select jsonb_agg(id) from public.persone where nome=$1 and cognome=$2",[name,surname]);
   assert.equal(persisted.length,1);assert.equal(new URL(page.url()).pathname,'/gestionale/soci/'+persisted[0]);
   assert.equal(await val('select count(*)::int from public.adesioni where persona_id=$1',[persisted[0]]),0);
   if(tab==='adesioni')await expect(page.getByRole('heading',{name:'Adesione della stagione corrente'})).toBeVisible();
  }finally{await browser.close();}
 }
 assert.deepEqual(await snapshot(),f.before);
 console.log('PASS SEMPL001 dedicated creation, actual persisted redirect, both continuation choices, duplicate submit, desktop/WebKit phone/tablet and linked-data preservation. Performance D18 NOT RUN.');
}finally{await db.end();}
