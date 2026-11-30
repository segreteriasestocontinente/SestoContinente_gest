import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {createClient} from '@supabase/supabase-js';
import {chromium,webkit,expect} from '@playwright/test';
const env=process.env, url=new URL(env.NEXT_PUBLIC_SUPABASE_URL||'http://invalid'), dbUrl=new URL(env.QA_DB_URL||'http://invalid'), origin='http://127.0.0.1:3314';
assert.equal(env.QA_ISOLATED_ENV,'true');assert.equal(env.SC_STRUCTURAL_RPC,'false');assert.equal(env.SC_STRUCTURAL_RPC_RELEASE,'false');
assert.ok(['localhost','127.0.0.1'].includes(url.hostname)&&url.port==='54321'&&['localhost','127.0.0.1'].includes(dbUrl.hostname)&&dbUrl.port==='54322'&&dbUrl.pathname==='/postgres');
const db=createClient(url.href,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}}), report=[];
async function ok(q){const {data,error}=await q;if(error)throw Error(error.code+' '+error.message);return data;}
function pass(s){report.push(s);console.log('PASS '+s);}
const run=randomUUID().slice(0,8),password='LocalQA-'+randomUUID(),email='responsabile-'+run+'@example.invalid';
const {user}=await ok(db.auth.admin.createUser({email,password,email_confirm:true}));
await ok(db.from('ruoli_utente').delete().eq('utente_id',user.id));
await ok(db.from('ruoli_utente').insert({utente_id:user.id,ruolo:'amministratore'}));
async function person(cognome){return (await ok(db.from('persone').insert({nome:'Collaudo',cognome:cognome+' '+run}).select('id,nome,cognome').single()));}
const staff=await person('Admin'),a=await person('Responsabile A'),b=await person('Responsabile B'),help=await person('Aiuto'),student=await person('Allievo'),student2=await person('Allievo B'),unqualified=await person('Senza qualifica');
await ok(db.from('collegamenti_persone').insert({utente_id:user.id,persona_id:staff.id,relazione:'titolare'}));
await ok(db.from('qualifiche_istruttori').insert([a,b,help].map(p=>({persona_id:p.id,titolo:'Qualifica QA'}))));
const date=n=>{const d=new Date();d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const season=(await ok(db.from('stagioni').insert({nome:'QA '+run,dal:date(-30),al:date(120),attiva:false}).select('id').single())).id;
for(const p of [student,student2]){const ad=(await ok(db.from('adesioni').insert({persona_id:p.id,stagione_id:season,stato:'attiva'}).select('id').single())).id;await ok(db.from('tesseramenti').insert({adesione_id:ad,ente:'QA',stato:'attiva',scade_il:date(100),numero_tessera:ad,emessa_il:date(-1)}));}
const catalog=(await ok(db.from('corsi').insert({nome:'QA Apnea '+run,tipo:'APNEA'}).select('id').single())).id;
const edition=(await ok(db.from('edizioni_corsi').insert({corso_id:catalog,stagione_id:season,nome:'QA Corso '+run,inizio:date(0),fine:date(30),direttore_id:a.id,stato:'attivo'}).select('id').single())).id;
await ok(db.from('assegnazioni_istruttori').insert({edizione_id:edition,persona_id:help.id,ruolo:'aiuto'}));
await ok(db.from('iscrizioni_corsi').insert([student,student2].map(p=>({persona_id:p.id,edizione_id:edition,stato:'iscritto'}))));
const old=(await ok(db.from('brevetti_allievi').insert({persona_id:student.id,edizione_id:edition,titolo:'QA storico '+run}).select('id,rilasciato_da_id').single()));assert.equal(old.rilasciato_da_id,a.id);
const base='/gestionale/corsi/'+edition;
const assignment=async()=>await ok(db.from('assegnazioni_istruttori').select('id,persona_id,ruolo').eq('edizione_id',edition).order('ruolo'));
const before=await assignment();assert.equal(before.length,2);
await mkdir('artifacts/responsabile-browser',{recursive:true});
for(const [engine,browserType,viewport,initial,target] of [['chromium',chromium,{width:1440,height:1000},a,b],['webkit',webkit,{width:390,height:844},b,a]]){
 const browser=await browserType.launch();try{
 const page=await browser.newPage({viewport,baseURL:origin});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/accedi');await page.locator('input[name=email]').first().fill(email);await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:'Accedi',exact:true}).click();
 await page.waitForURL(u=>u.pathname.startsWith('/gestionale'),{timeout:30000});
 const noOld=async()=>assert.doesNotMatch(await page.locator('body').innerText(),/\bdirettore\b/i);
 await page.goto(base+'?tab=configurazione');await expect(page.locator('.sc-course-staff-summary')).toContainText(initial.cognome);await noOld();
 await page.getByRole('button',{name:'Modifica configurazione',exact:true}).click();
 const panel=page.getByRole('dialog',{name:'Modifica configurazione'}),select=panel.locator('select[name=direttore_id]');
 await expect(select).toHaveValue(initial.id);await expect(select).toHaveCount(1);await expect(select.locator('option[value="'+help.id+'"]')).toHaveCount(0);await expect(select.locator('option[value="'+student.id+'"]')).toHaveCount(0);await expect(select.locator('option[value="'+unqualified.id+'"]')).toHaveCount(0);
 await select.selectOption(target.id);await panel.locator('input[name=costo_corso]').fill('');await noOld();
 await panel.getByRole('button',{name:'Salva modifiche',exact:true}).click();
 await expect(panel).toBeHidden({timeout:30000});await expect(page.locator('.sc-course-staff-summary')).toContainText(target.cognome);
 await page.reload();await expect(page.locator('.sc-course-staff-summary')).toContainText(target.cognome);await noOld();
 const rows=await assignment();assert.equal(rows.length,2);assert.equal(rows.find(r=>r.ruolo==='responsabile').persona_id,target.id);assert.equal(rows.find(r=>r.ruolo==='responsabile').id,before.find(r=>r.ruolo==='responsabile').id);assert.deepEqual(rows.find(r=>r.ruolo==='aiuto'),before.find(r=>r.ruolo==='aiuto'));
 const e=await ok(db.from('edizioni_corsi').select('direttore_id,costo_corso').eq('id',edition).single());assert.equal(e.direttore_id,target.id);assert.equal(e.costo_corso,null);
 await page.screenshot({path:'artifacts/responsabile-browser/'+engine+'-configurazione.png',fullPage:true});
 await page.goto(base+'?tab=istruttori');await noOld();await expect(page.getByRole('button',{name:'Aggiungi aiuto istruttore'})).toBeVisible();
 await page.goto(base+'?tab=brevetti');await noOld();await expect(page.getByRole('columnheader',{name:'Istruttore responsabile al rilascio'})).toBeVisible();await expect(page.getByRole('row').filter({hasText:'QA storico '+run})).toContainText(a.cognome);
 if(engine==='chromium'){
  await page.getByRole('link',{name:'Registra brevetto',exact:true}).click();
  const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();
  await dialog.locator('select[name=persona_id]').selectOption(student2.id);
  const originSelect=dialog.locator('select[name=origine]');if(await originSelect.count())await originSelect.selectOption('interno');
  await dialog.locator('select[name=edizione_id]').selectOption(edition);
  await dialog.locator('input[name=titolo]').fill('QA nuovo '+run);
  await dialog.getByRole('button',{name:/Salva|Registra/}).click();
  await expect.poll(async()=> (await ok(db.from('brevetti_allievi').select('rilasciato_da_id').eq('edizione_id',edition).eq('persona_id',student2.id))).map(r=>r.rilasciato_da_id),{timeout:30000}).toEqual([b.id]);
  await page.goto(base+'?tab=brevetti');await expect(page.getByRole('row').filter({hasText:'QA nuovo '+run})).toContainText(b.cognome);await noOld();
 }
 await page.goto('/gestionale/corsi');await noOld();await expect(page.locator('article').filter({hasText:'QA Corso '+run})).toContainText(target.cognome);
 await page.goto('/gestionale/report');await noOld();await page.goto(base+'?tab=cronologia');await noOld();
 assert.deepEqual(errors,[]);pass(engine+' login reale, modifica unica, reload, aiuto invariato, schermate senza vecchio ruolo, brevetti');
 }finally{await browser.close();}
}
assert.equal((await ok(db.from('brevetti_allievi').select('rilasciato_da_id').eq('id',old.id).single())).rilasciato_da_id,a.id);
await writeFile('artifacts/responsabile-browser/report.json',JSON.stringify(report,null,2));
