// SEMPL007 focused contextual continuity, stale writes and dirty drafts; no benchmark.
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
 const staff=await login(f.accounts.segreteria);
 const person=f.people.browser,adhesion=f.rows.browser,other=f.people.unused;
 const edit='/gestionale/moduli/adesioni?edit='+adhesion+'&persona='+person;
 const detail='/gestionale/soci/'+person;
 const original=await val('select to_jsonb(a) from public.adesioni a where id=$1',[adhesion]);
 const read=()=>val('select to_jsonb(a) from public.adesioni a where id=$1',[adhesion]);
 const {browser,page}=await browserSession(chromium,{width:1440,height:1000},'segreteria');
 try{
  // Reject mismatched URL context without showing a different person's editor.
  await page.goto(origin+'/gestionale/moduli/adesioni?edit='+adhesion+'&persona='+other);
  await expect(page.getByText('L’adesione non è disponibile per la persona selezionata.',{exact:true})).toBeVisible();
  assert.equal(await page.locator('dialog[open] input[name=adesione_attesa]').count(),0);
  await page.goto(origin+edit);
  const panel=page.locator('dialog[data-sc-panel][open]');
  await expect(panel).toBeVisible();
  const form=panel.locator('form').filter({has:page.locator('input[name=adesione_attesa]')}).first();
  const note=form.locator('textarea[name=note]');
  const draft='QA bozza '+randomUUID(),winner='QA concorrente '+randomUUID();
  await note.fill(draft);
  // A real concurrent update from another authenticated operator; revision must advance.
  const admin=await login(f.accounts.amministratore);
  await ok(admin.from('adesioni').update({note:winner}).eq('id',adhesion).eq('revisione_sempl',original.revisione_sempl).select('id').single());
  await form.getByRole('button',{name:'Salva modifiche',exact:true}).click();
  await expect(form.getByRole('alert')).toContainText('è cambiata');
  await expect(note).toHaveValue(draft);
  assert.equal((await read()).note,winner);
  const cancel=form.getByRole('link',{name:'Annulla / torna indietro',exact:true});
  await cancel.click();
  const guard=page.getByRole('dialog',{name:'Modifiche non salvate'});
  await expect(guard).toBeVisible();await guard.getByRole('button',{name:'Continua a modificare'}).click();
  await expect(note).toHaveValue(draft);
  await cancel.click();await guard.getByRole('button',{name:'Esci senza salvare'}).click();
  await page.waitForURL(u=>u.pathname===detail&&u.searchParams.get('tab')==='adesioni');
  assert.equal((await read()).note,winner);
  // Reopen authoritative state, save a new value and return directly to the same person.
  await page.goto(origin+edit);
  const current=page.locator('dialog[data-sc-panel][open] form').filter({has:page.locator('input[name=adesione_attesa]')}).first();
  await expect(current.locator('textarea[name=note]')).toHaveValue(winner);
  await current.locator('textarea[name=note]').fill('QA salvata');
  await current.getByRole('button',{name:'Salva modifiche',exact:true}).click();
  await page.waitForURL(u=>u.pathname===detail&&u.searchParams.get('tab')==='adesioni'&&u.searchParams.get('msg')==='elemento_salvato');
  await expect(page.getByRole('status').filter({hasText:'Modifiche salvate correttamente.'})).toBeVisible();
  const saved=await read();assert.equal(saved.note,'QA salvata');assert.equal(saved.persona_id,person);assert.equal(saved.stagione_id,original.stagione_id);assert.equal(saved.stato,original.stato);assert.equal(saved.verbale_cda_id,original.verbale_cda_id);
  assert.equal(saved.revisione_sempl,original.revisione_sempl+2);
  // Both entry points to identity use the existing optimistic-concurrency editor.
  await page.goto(origin+'/gestionale/moduli/anagrafiche?edit='+person);
  await page.waitForURL(u=>u.pathname===detail&&u.searchParams.get('tab')==='anagrafica'&&u.searchParams.get('modifica')==='1');
  const personPanel=page.locator('dialog[data-sc-panel][open]');
  await expect(personPanel).toBeVisible();
  const phone=personPanel.locator('input[name=telefono]');
  await phone.fill('059000123');
  await ok(admin.from('persone').update({telefono:'059000456'}).eq('id',person).select('id').single());
  await personPanel.getByRole('button',{name:'Salva modifiche',exact:true}).click();
  await expect(personPanel.getByRole('alert')).toContainText('modificata da un altro operatore');
  await expect(phone).toHaveValue('059000123');
  assert.equal(await val('select telefono from public.persone where id=$1',[person]),'059000456');
  await personPanel.getByRole('button',{name:'Annulla',exact:true}).click();
  await guard.getByRole('button',{name:'Esci senza salvare'}).click();
  await expect(personPanel).toHaveCount(0);
  await page.goto(origin+detail+'?tab=anagrafica&modifica=1');
  await expect(personPanel.locator('input[name=telefono]')).toHaveValue('059000456');
  await personPanel.locator('input[name=telefono]').fill('059000789');
  await personPanel.getByRole('button',{name:'Salva modifiche',exact:true}).click();
  await page.waitForURL(u=>u.pathname===detail&&u.searchParams.get('msg')==='salvato');
  assert.equal(await val('select telefono from public.persone where id=$1',[person]),'059000789');
 }finally{await browser.close();}
 for(const viewport of [{width:390,height:844},{width:834,height:1112}]){
  const {browser,page}=await browserSession(webkit,viewport,'segreteria');
  try{
   await page.goto(origin+edit);
   const form=page.locator('dialog[data-sc-panel][open] form').filter({has:page.locator('input[name=adesione_attesa]')}).first();
   await expect(form).toBeVisible();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'horizontal overflow');
   const note=form.locator('textarea[name=note]');await note.fill('QA non salvata '+viewport.width);
   await form.getByRole('link',{name:'Annulla / torna indietro',exact:true}).click();
   await page.getByRole('dialog',{name:'Modifiche non salvate'}).getByRole('button',{name:'Continua a modificare'}).click();
   await expect(note).toHaveValue('QA non salvata '+viewport.width);
   await form.getByRole('link',{name:'Annulla / torna indietro',exact:true}).click();
   await page.getByRole('dialog',{name:'Modifiche non salvate'}).getByRole('button',{name:'Esci senza salvare'}).click();
   await page.waitForURL(u=>u.pathname===detail&&u.searchParams.get('tab')==='adesioni');
   assert.equal((await read()).note,'QA salvata');
  }finally{await browser.close();}
 }
 assert.deepEqual(await snapshot(),f.before);
 console.log('PASS SEMPL007 scoped identity, authoritative refresh, stale adhesion/profile CAS, retained drafts, explicit cancel and return, desktop/WebKit phone/tablet, linked data. D18 NOT RUN.');
}finally{await db.end();}
