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
 const staff=await account('segreteria','staff'),student=await account('socio','student'),director=await account('istruttore','director'),other=await account('socio','other');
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
 const f=await fixture('storico personale',22);
 const lesson=await val('select id from public.lezioni where edizione_id=$1',[f.id]);
 await ok(staffApi.from('presenze').insert({lezione_id:lesson,persona_id:student.person,presente:true,nota_didattica:'QA riservata'}));
 const original=await val('select to_jsonb(p) from public.presenze p where lezione_id=$1 and persona_id=$2',[lesson,student.person]);
 const ownRows=()=>studentApi.from('presenze').select('id,lezione_id,persona_id,presente,registrata_il').eq('lezione_id',lesson);
 const visibleLessons=()=>studentApi.from('lezioni').select('id,titolo,inizio').eq('id',lesson);
 check((await ok(ownRows())).length===1&&(await ok(visibleLessons())).length===1,'before withdrawal own presence and lesson visible');
 await ok(staffApi.from('iscrizioni_corsi').update({stato:'ritirato'}).eq('id',f.enrollment).select('id').single());
 check((await ok(ownRows())).length===1&&(await ok(visibleLessons())).length===0,'REPRODUCED own historical attendance still allowed but lesson details denied after withdrawal');
 const otherApi=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 await ok(otherApi.auth.signInWithPassword({email:other.email,password}));
 check((await ok(otherApi.from('presenze').select('id').eq('lezione_id',lesson))).length===0,'unrelated account denied historical attendance');
 device='desktop';engine=await chromium.launch();ctx=await engine.newContext({viewport:{width:1440,height:1000}});p=await ctx.newPage();
 const errors=[];p.on('pageerror',err=>errors.push(err.message));
 await p.goto(origin+'/accedi');await p.locator('input[name=email]').first().fill(student.email);await p.locator('input[name=password]').fill(password);await p.getByRole('button',{name:'Accedi',exact:true}).click();
 await p.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});
 await p.goto(origin+'/area-personale/corsi?tab=presenze');
 const entry=p.locator('article').filter({hasText:'Presenza storica · dettagli della lezione non disponibili'});
 await expect(entry).toBeVisible({timeout:30000});
 await expect(entry).toContainText('CONT Browser student');await expect(entry).toContainText('Presente');await expect(entry).toContainText('Registrata il');
 await expect(entry).not.toContainText('QA riservata');await expect(entry.locator('select,input,button')).toHaveCount(0);
 check(true,'CONT-014 own historical attendance visible without private lesson or note details');
 await p.screenshot({path:output+'/cont014-storico-personale.png'});
 await p.goto(origin+'/area-personale/corsi?tab=lezioni');await expect(p.getByText('Nessuna lezione visibile.',{exact:true})).toBeVisible();
 assert.deepEqual(await val('select to_jsonb(p) from public.presenze p where lezione_id=$1 and persona_id=$2',[lesson,student.person]),original);
 check(true,'future lessons remain inaccessible; historical row unchanged');
 assert.deepEqual(errors,[]);
 await writeFile(output+'/cont014-report.json',JSON.stringify({result:'PASS',checks:report},null,2));
}catch(err){
 if(p)await p.screenshot({path:output+'/'+device+'-failure.png'}).catch(()=>{});
 await writeFile(output+'/cont014-report.json',JSON.stringify({result:'FAIL',device,checks:report,error:String(err.message)},null,2));throw err;
}finally{await ctx?.close();await engine?.close();await db.end();}
