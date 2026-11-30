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
 const f=await fixture('notifiche',22);
 // New notification checks only; the cancellation transaction itself was already validated.
 const preview=await ok(staffApi.rpc('anteprima_annullamento_corso',{p_edizione:f.id}));
 await ok(staffApi.rpc('annulla_corso_guidato',{p_edizione:f.id,p_token:preview.token}));
 const notices=(client)=>client.from('notifiche').select('id,tipo,titolo,messaggio,riferimento').like('riferimento',f.id+':corso_annullato:%');
 const directorApi=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 await ok(directorApi.auth.signInWithPassword({email:director.email,password}));
 const otherApi=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 await ok(otherApi.auth.signInWithPassword({email:other.email,password}));
 for(const [client,label] of [[studentApi,'socio'],[directorApi,'istruttore']]){
  const rows=await ok(notices(client));check(rows.length===1&&rows[0].messaggio.includes('«'+f.name+'»'),label+' sees exact cancelled course name once');
 }
 check((await ok(notices(otherApi))).length===0,'unrelated account cannot read cancellation notification');
 // A real stored synthetic document, followed by metadata with no file.
 const doc=randomUUID(),storagePath=student.id+'/certificati/'+doc+'.pdf',bytes=Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF');
 await ok(admin.storage.from('sesto-documenti').upload(storagePath,bytes,{contentType:'application/pdf'}));
 await db.query("insert into public.documenti(id,nome,categoria,ambito,visibilita,utente_id,persona_id,percorso_storage,mime,dimensione_bytes,caricato_da) values($1,'QA certificato','Certificato medico','personale','proprietario',$2,$3,$4,'application/pdf',$5,$2)",[doc,student.id,student.person,storagePath,bytes.length]);
 const cert=await val("insert into public.certificati_medici(persona_id,documento_id,rilasciato_il,scade_il,creato_il) values($1,$2,current_date-90,current_date+90,now()-interval '1 minute') returning id",[student.person,doc]);
 await db.query("update public.certificati_medici set esito_verifica='valido' where id=$1",[cert]);
 await db.query("insert into public.certificati_medici(persona_id,rilasciato_il,scade_il) values($1,current_date-60,current_date+90)",[student.person]);
 async function login(page,a){
  await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(a.email);await page.locator('input[name=password]').fill(password);
  await page.getByRole('button',{name:'Accedi',exact:true}).click();
  await page.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});
 }
 device='desktop';engine=await chromium.launch();
 for(const [a,role,link] of [[student,'socio','Consulta le tue iscrizioni'],[director,'istruttore','Consulta le lezioni come istruttore']]){
  ctx=await engine.newContext({viewport:{width:1440,height:1000}});p=await ctx.newPage();await login(p,a);
  await p.goto(origin+'/notifiche');
  const notice=p.locator('article').filter({hasText:'«'+f.name+'»'});
  await expect(notice).toBeVisible({timeout:30000});
  await expect(notice.getByRole('link',{name:link,exact:true})).toBeVisible();
  await p.screenshot({path:output+'/'+role+'-notifica.png'});
  await notice.getByRole('link',{name:link,exact:true}).click();
  await p.waitForURL(u=>role==='socio'?u.pathname==='/area-personale/corsi':u.pathname==='/istruttore'&&u.searchParams.get('edizione')===f.id);
  if(role==='socio'){
   await p.goto(origin+'/area-personale?tab=notifiche');
   await expect(p.locator('article').filter({hasText:'«'+f.name+'»'}).getByRole('link',{name:link,exact:true})).toBeVisible();
   await p.goto(origin+'/area-personale');
   const medical=p.getByRole('heading',{name:'Certificato medico',exact:true}).locator('..');
   await expect(medical.getByText(/· Valido/)).toBeVisible();
   await expect(medical.getByRole('link',{name:'Apri certificato'})).toHaveAttribute('href','/documenti/'+doc);
   await p.screenshot({path:output+'/socio-certificato.png'});
   check(true,'CONT-011 personal overview reflects actual latest uploaded certificate');
  }
  check(true,'CONT-010 '+role+' browser notification and destination');
  await ctx.close();ctx=null;p=null;
 }
 await writeFile(output+'/cont010-011-report.json',JSON.stringify({result:'PASS',checks:report},null,2));
}catch(err){
 if(p)await p.screenshot({path:output+'/'+device+'-failure.png'}).catch(()=>{});
 await writeFile(output+'/cont010-011-report.json',JSON.stringify({result:'FAIL',device,checks:report,error:String(err.message)},null,2));
 throw err;
}finally{await ctx?.close();await engine?.close();await db.end();}
