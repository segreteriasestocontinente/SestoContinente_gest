// Real browser and real JWT, disposable local Supabase only. Sequential devices.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {createClient} from '@supabase/supabase-js';
import {chromium,webkit,devices,expect} from '@playwright/test';
import pg from 'pg';
const {Client}=pg,e=process.env,output='artifacts/continuity';
const api=new URL(e.NEXT_PUBLIC_SUPABASE_URL||'http://invalid'),dbUrl=new URL(e.QA_DB_URL||'http://invalid');
const origin='http://127.0.0.1:3314',local=u=>['localhost','127.0.0.1'].includes(u.hostname);
assert.ok(e.QA_ISOLATED_ENV==='true'&&e.MEMBER_QA_LOCAL_ONLY==='1'&&e.SESTO_EMAIL_MODE==='simulate');
assert.equal(e.SC_STRUCTURAL_RPC,'false');assert.equal(e.SC_STRUCTURAL_RPC_RELEASE,'false');
assert.ok(local(api)&&api.port==='54321'&&local(dbUrl)&&dbUrl.port==='54322'&&dbUrl.pathname==='/postgres');
assert.ok(e.SUPABASE_SERVICE_ROLE_KEY&&e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
await mkdir(output,{recursive:true});
const admin=createClient(api.href,e.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const db=new Client({connectionString:dbUrl.href});await db.connect();
const password='QA-Local-'+randomUUID(),run=randomUUID().slice(0,8),report=[];
const check=(condition,label)=>{assert.ok(condition,label);report.push(label);console.log('PASS '+label);};
async function ok(query){const {data,error}=await query;if(error)throw Error(error.code+' '+error.message);return data;}
async function val(sql,args=[]){return Object.values((await db.query(sql,args)).rows[0])[0];}
async function account(role,suffix){
 const email='continuity-'+run+'-'+suffix+'@example.invalid';
 const {user}=await ok(admin.auth.admin.createUser({email,password,email_confirm:true}));
 const person=randomUUID();
 await db.query('insert into public.persone(id,nome,cognome) values($1,$2,$3)',[person,'QA','CONT Browser '+suffix]);
 await db.query("insert into public.collegamenti_persone values($1,$2,'titolare')",[user.id,person]);
 await db.query('insert into public.ruoli_utente(utente_id,ruolo) values($1,$2)',[user.id,role]);
 return {email,id:user.id,person};
}
let engine,ctx,p,device='setup';
try{
 const staff=await account('segreteria','staff'),student=await account('socio','student'),director=await account('istruttore','director');
 const staffApi=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 await ok(staffApi.auth.signInWithPassword({email:staff.email,password}));
 const studentApi=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 await ok(studentApi.auth.signInWithPassword({email:student.email,password}));
 // Only the disposable loopback database; never change hosted seasons.
 await db.query('update public.stagioni set attiva=false where attiva');
 const season=await val("insert into public.stagioni(nome,dal,al,attiva) values($1,current_date-30,current_date+120,true) returning id",['QA Browser '+run]);
 check(await val('select attiva from public.stagioni where id=$1',[season])===true,'fixture active season');
 for(const person of [student.person,director.person]){
  const ad=await val("insert into public.adesioni(stagione_id,persona_id,stato) values($1,$2,'attiva') returning id",[season,person]);
  await db.query("insert into public.tesseramenti(adesione_id,ente,stato,scade_il,numero_tessera,emessa_il) values($1::uuid,'QA','attiva',current_date+100,$1::uuid::text,(now() AT TIME ZONE 'Europe/Rome')::date)",[ad]);
 }
 await db.query("insert into public.qualifiche_istruttori(persona_id,titolo) values($1,'QA istruttore')",[director.person]);
 const catalog=await val("insert into public.corsi(nome,tipo) values($1,'APNEA') returning id",['QA Browser '+run]);
 const pool=await val("insert into public.piscine(nome) values($1) returning id",['QA Browser '+run]);
 const lane=await val("insert into public.corsie(piscina_id,numero) values($1,1) returning id",[pool]);
 async function createLesson(edition,day){
  const start=new Date(Date.now()+day*86400000).toISOString(),end=new Date(Date.parse(start)+3600000).toISOString();
  return ok(staffApi.rpc('crea_lezione_guidata',{p_edizione:edition,p_titolo:'QA lezione '+day,p_inizio:start,p_fine:end,p_piscina:pool,p_corsie:[lane],p_esercizi:null,p_materiale:null}));
 }
 async function fixture(label,offset){
  const name='QA Annullamento '+run+' '+label;
  const id=await val("insert into public.edizioni_corsi(corso_id,stagione_id,nome,inizio,fine,direttore_id,stato,costo_corso) values($1,$2,$3,current_date-7,current_date+60,$4,'attivo',0) returning id",[catalog,season,name,director.person]);
  await db.query("insert into public.assegnazioni_istruttori(edizione_id,persona_id,ruolo) values($1,$2,'responsabile')",[id,director.person]);
  const enrollment=await val("insert into public.iscrizioni_corsi(edizione_id,persona_id,stato) values($1,$2,'iscritto') returning id",[id,student.person]);
  await db.query("insert into public.addebiti_corsi(iscrizione_id,importo_dovuto) values($1,50) on conflict do nothing",[enrollment]);
  await createLesson(id,offset);
  return {id,name,enrollment};
 }
 const state=id=>val('select stato from public.edizioni_corsi where id=$1',[id]);
 const historical=id=>val("select jsonb_build_object('iscrizioni',(select jsonb_agg(to_jsonb(i) order by i.id) from public.iscrizioni_corsi i where edizione_id=$1),'addebiti',(select jsonb_agg(to_jsonb(a) order by a.id) from public.addebiti_corsi a join public.iscrizioni_corsi i on i.id=a.iscrizione_id where i.edizione_id=$1))",[id]);
 async function login(page,a){
  await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(a.email);await page.locator('input[name=password]').fill(password);
  await page.getByRole('button',{name:'Accedi',exact:true}).click();
  await page.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});
 }
 async function openCourse(page,f){
  await page.goto(origin+'/gestionale/corsi/'+f.id+'?tab=configurazione');await expect(page.getByRole('heading',{name:f.name,exact:true})).toBeVisible({timeout:30000});
  await page.getByRole('button',{name:'Annulla corso',exact:true}).click();
  const panel=page.getByRole('dialog',{name:'Annulla corso · '+f.name});
  await expect(panel).toBeVisible();return panel;
 }
 for(const [name,browserType,options,offset] of [
  ['desktop',chromium,{viewport:{width:1440,height:1000}},22],
  ['ipad',webkit,devices['iPad (gen 7)'],26],
  ['iphone',webkit,devices['iPhone 13'],30]
 ]){
  device=name;const f=await fixture(name,offset);
  engine=await browserType.launch();ctx=await engine.newContext(options);p=await ctx.newPage();
  const errors=[];p.on('pageerror',err=>errors.push(err.message));
  await login(p,staff);let panel=await openCourse(p,f);
  await expect(panel.getByText('1 lezioni non terminate da annullare',{exact:true})).toBeVisible();
  await expect(panel.getByText('1 prenotazioni corsie da liberare',{exact:true})).toBeVisible();
  await p.screenshot({path:output+'/'+name+'-preview.png'});
  const before=await historical(f.id);
  // Real user: required checkbox prevents submitting an unconfirmed destructive action.
  await panel.getByRole('button',{name:'Annulla definitivamente il corso'}).click();
  check(await state(f.id)==='attivo',name+' unchecked confirmation does not write');
  await createLesson(f.id,offset+1);
  await panel.getByRole('checkbox',{name:'Confermo l’annullamento del corso'}).check();
  await panel.getByRole('button',{name:'Annulla definitivamente il corso'}).click();
  await expect(panel.getByRole('alert')).toContainText('La situazione è cambiata',{timeout:20000});
  check(await state(f.id)==='attivo',name+' stale preview rejected without cancellation');
  assert.deepEqual(await historical(f.id),before);
  await p.screenshot({path:output+'/'+name+'-stale.png'});
  // Reload is explicit; accept any beforeunload prompt from unsaved checkbox.
  p.once('dialog',d=>d.accept());await p.reload();
  await p.getByRole('button',{name:'Annulla corso',exact:true}).click();
  panel=p.getByRole('dialog',{name:'Annulla corso · '+f.name});
  await expect(panel.getByText('2 lezioni non terminate da annullare',{exact:true})).toBeVisible();
  await expect(panel.getByText('2 prenotazioni corsie da liberare',{exact:true})).toBeVisible();
  await panel.getByRole('checkbox',{name:'Confermo l’annullamento del corso'}).check();
  await panel.getByRole('button',{name:'Annulla definitivamente il corso'}).click();
  await p.waitForURL(u=>u.searchParams.get('msg')==='annullato',{timeout:30000});
  await expect(p.getByText(/Corso annullato\. Le lezioni non terminate/)).toBeVisible();
  await expect(p.getByRole('button',{name:'Annulla corso',exact:true})).toHaveCount(0);
  check(await state(f.id)==='annullato',name+' course cancelled');
  check(await val("select count(*)::int from public.lezioni where edizione_id=$1 and annullata_il is not null",[f.id])===2,name+' lessons cancelled');
  check(await val("select count(*)::int from public.prenotazioni_corsie b join public.lezioni l on l.id=b.lezione_id where l.edizione_id=$1 and b.stato='confermata'",[f.id])===0,name+' lanes released');
  assert.deepEqual(await historical(f.id),before);
  check(await val("select count(*)::int from public.notifiche where utente_id=$1 and riferimento like $2",[student.id,f.id+':corso_annullato:%'])===1,name+' notification exactly once; historical rows unchanged');
  const denied=await studentApi.rpc('anteprima_annullamento_corso',{p_edizione:f.id});
  check(denied.error?.code==='42501',name+' unauthorized preview denied by real JWT');
  assert.deepEqual(errors,[],name+' browser page errors');
  await p.screenshot({path:output+'/'+name+'-cancelled.png'});
  await ctx.close();await engine.close();ctx=null;engine=null;p=null;
 }
 await writeFile(output+'/browser-report.json',JSON.stringify({result:'PASS',checks:report},null,2));
}catch(err){
 if(p)await p.screenshot({path:output+'/'+device+'-failure.png'}).catch(()=>{});
 await writeFile(output+'/browser-report.json',JSON.stringify({result:'FAIL',device,checks:report,error:String(err.message)},null,2));
 throw err;
}finally{await ctx?.close();await engine?.close();await db.end();}
