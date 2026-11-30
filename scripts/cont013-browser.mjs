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
 const staff=await account('segreteria','staff'),student=await account('socio','student'),director=await account('istruttore','director'),second=await account('socio','second');
 const staffApi=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 await ok(staffApi.auth.signInWithPassword({email:staff.email,password}));
 const studentApi=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 await ok(studentApi.auth.signInWithPassword({email:student.email,password}));
 // Only the disposable loopback database; never change hosted seasons.
 await db.query('update public.stagioni set attiva=false where attiva');
 const season=await val("insert into public.stagioni(nome,dal,al,attiva) values($1,current_date-30,current_date+120,true) returning id",['QA Browser '+run]);
 check(await val('select attiva from public.stagioni where id=$1',[season])===true,'fixture active season');
 for(const person of [student.person,director.person,second.person]){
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
 const f=await fixture('concorrenza',22);
 const lesson=await val('select id from public.lezioni where edizione_id=$1',[f.id]);
 await db.query("insert into public.iscrizioni_corsi(edizione_id,persona_id,stato) values($1,$2,'iscritto')",[f.id,second.person]);
 const instructorApi=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 await ok(instructorApi.auth.signInWithPassword({email:director.email,password}));
 const row=(person)=>staffApi.from('presenze').select('id,presente,nota_didattica').eq('lezione_id',lesson).eq('persona_id',person).maybeSingle();
 const get=person=>ok(row(person));
 const write=(client,person,presente,nota_didattica)=>ok(client.from('presenze').upsert({lezione_id:lesson,persona_id:person,presente,nota_didattica},{onConflict:'lezione_id,persona_id'}));
 // Reproduce the old unguarded upserts with two actual JWTs.
 await write(staffApi,student.person,true,'QA iniziale');
 const stale=await get(student.person);
 await write(instructorApi,student.person,false,'QA rettifica');
 await ok(staffApi.from('presenze').upsert([{lezione_id:lesson,persona_id:student.person,presente:stale.presente}],{onConflict:'lezione_id,persona_id'}));
 check((await get(student.person)).presente===true,'REPRODUCED legacy stale staff upsert overwrote instructor correction');
 // Restore only the synthetic row to the starting condition.
 await write(instructorApi,student.person,false,'QA rettifica');
 const fresh=await get(student.person),missing={id:null,presente:null,nota_didattica:null};
 const change=(persona_id,attesa,presente,modifica_nota=false,nota_didattica)=>({persona_id,attesa,presente,modifica_nota,nota_didattica});
 const save=(client,rows)=>client.rpc('salva_presenze_confrontate',{p_lezione:lesson,p_righe:rows});
 const conflict=await save(staffApi,[change(second.person,missing,true),change(student.person,stale,false)]);
 check(conflict.error?.code==='P3810','stale multi-row request rejected');
 check(await get(second.person)===null,'atomic rollback does not save other row');
 check(JSON.stringify(await get(student.person))===JSON.stringify(fresh),'original presence and note preserved');
 await ok(save(staffApi,[change(student.person,fresh,true)]));
 check((await get(student.person)).nota_didattica==='QA rettifica','staff correction preserves instructor note');
 const latest=await get(student.person);
 await ok(save(instructorApi,[change(student.person,latest,true,true,'QA nota nuova')]));
 const noteConflict=await save(instructorApi,[change(student.person,latest,false,true,'QA nota obsoleta')]);
 check(noteConflict.error?.code==='P3810'&&(await get(student.person)).nota_didattica==='QA nota nuova','stale instructor note cannot overwrite');
 const simultaneous=await Promise.all([save(staffApi,[change(second.person,missing,true)]),save(instructorApi,[change(second.person,missing,false)])]);
 check(simultaneous.filter(x=>!x.error).length===1&&simultaneous.filter(x=>x.error?.code==='P3810').length===1,'concurrent first insert: one succeeds, one rejected');
 const denied=await save(studentApi,[change(student.person,await get(student.person),false)]);
 check(denied.error?.code==='42501','student cannot mutate attendance');
 // Real separate browser sessions: unchanged staff values are not resent; stale deliberate edit is blocked.
 device='desktop';engine=await chromium.launch();
 const contexts=[];
 try{
  async function login(a){const c=await engine.newContext({viewport:{width:1440,height:1000}});contexts.push(c);const page=await c.newPage();await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(a.email);await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:'Accedi',exact:true}).click();await page.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});return page;}
  p=await login(staff);const teacher=await login(director);
  const staffPath=origin+'/gestionale/corsi/'+f.id+'?tab=presenze&lezione='+lesson,teacherPath=origin+'/istruttore?tab=presenze&edizione='+f.id+'&lezione='+lesson;
  await p.goto(staffPath);await teacher.goto(teacherPath);
  const field=p.locator('select[name="pres_'+student.person+'"]'),other=p.locator('select[name="pres_'+second.person+'"]');
  const card=teacher.locator('article.sc-attendance-item').filter({hasText:'CONT Browser student'});
  await expect(field).toHaveValue('si');await expect(card.locator('select[name=presente]')).toHaveValue('si');
  await card.locator('select[name=presente]').selectOption('no');
  await card.getByRole('button',{name:'Aggiorna presenza'}).click();await teacher.waitForURL(u=>u.searchParams.get('msg')==='ok');
  await other.selectOption((await other.inputValue())==='si'?'no':'si');
  await p.getByRole('button',{name:'Salva presenze'}).click();await p.waitForURL(u=>u.searchParams.get('msg')==='presenze_salvate');
  check((await get(student.person)).presente===false,'browser unchanged old staff value does not overwrite instructor');
  // Explicit stale edit: instructor changes absent->present before staff submits stale absent->present.
  await p.goto(staffPath);await teacher.goto(teacherPath);
  await expect(field).toHaveValue('no');await card.locator('select[name=presente]').selectOption('si');
  await card.getByRole('button',{name:'Aggiorna presenza'}).click();await teacher.waitForURL(u=>u.searchParams.get('msg')==='ok');
  await field.selectOption('si');await p.getByRole('button',{name:'Salva presenze'}).click();
  await expect(p.getByRole('alert').filter({hasText:'Il registro è cambiato'})).toBeVisible({timeout:20000});
  check((await get(student.person)).presente===true,'browser explicit stale change rejected');
  await p.screenshot({path:output+'/cont013-conflitto.png'});
 }finally{for(const c of contexts)await c.close();p=null;}
 await writeFile(output+'/cont013-report.json',JSON.stringify({result:'PASS',checks:report},null,2));
}catch(err){
 if(p)await p.screenshot({path:output+'/'+device+'-failure.png'}).catch(()=>{});
 await writeFile(output+'/cont013-report.json',JSON.stringify({result:'FAIL',device,checks:report,error:String(err.message)},null,2));throw err;
}finally{await ctx?.close();await engine?.close();await db.end();}
