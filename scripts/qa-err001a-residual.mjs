import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createClient} from '@supabase/supabase-js';
import {chromium,webkit,expect} from '@playwright/test';
import {PDFDocument} from 'pdf-lib';
import pg from 'pg';
const e=process.env,apiUrl=new URL(e.NEXT_PUBLIC_SUPABASE_URL),dbUrl=new URL(e.QA_DB_URL),origin='http://127.0.0.1:3314';
assert.equal(e.QA_ISOLATED_ENV,'true');assert.equal(e.MEMBER_QA_LOCAL_ONLY,'1');
assert.equal(e.SC_STRUCTURAL_RPC+'/'+e.SC_STRUCTURAL_RPC_RELEASE,'false/false');
assert.equal(e.SESTO_EMAIL_MODE,'simulate');assert.equal(e.EMAIL_AUTOMATIC_NOTIFICATIONS,'false');
assert.ok(['localhost','127.0.0.1'].includes(apiUrl.hostname)&&apiUrl.port==='54321'&&['localhost','127.0.0.1'].includes(dbUrl.hostname)&&dbUrl.port==='54322'&&dbUrl.pathname==='/postgres');
const db=new pg.Client({connectionString:dbUrl.href});await db.connect();
const client=key=>createClient(apiUrl.href,key,{auth:{persistSession:false,autoRefreshToken:false}});
const service=client(e.SUPABASE_SERVICE_ROLE_KEY),guest=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
const ok=async p=>{const r=await p;if(r.error)throw Error('Local QA: '+r.error.code+' '+r.error.message);return r.data;};
const denied=async(p,label)=>{const r=await p;assert.ok(r.error||Array.isArray(r.data)&&r.data.length===0,label+' unexpectedly succeeded');};
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const date=async n=>val("select ((now() AT TIME ZONE 'Europe/Rome')::date+$1::int)::text",[n]);
const hash=b=>createHash('sha256').update(b).digest('hex');
const medical='/area-personale/certificato/documento/',register='/gestionale/moduli/certificati';
const out=join(e.RUNNER_TEMP,'err001a-screens');await mkdir(out,{recursive:true});
async function account(role,label,birth='1990-01-01'){
 const email='err001a-'+randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID(),{user}=await ok(service.auth.admin.createUser({email,password,email_confirm:true}));
 const person=await val("insert into public.persone(nome,cognome,data_nascita,luogo_nascita) values('QA',$1,$2,'Modena') returning id",[label,birth]);
 await db.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'titolare')",[user.id,person]);
 if(role)await db.query('insert into public.ruoli_utente(utente_id,ruolo) values($1,$2)',[user.id,role]);
 const api=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);await ok(api.auth.signInWithPassword({email,password}));
 return {id:user.id,person,email,password,api,label};
}
const pdf=async text=>{const p=await PDFDocument.create();p.addPage().drawText(text);return Buffer.from(await p.save());};
async function document(a,label,category,folder='documenti',linkedPerson=a.person,upload=true){
 const id=randomUUID(),bytes=await pdf(label),path=a.id+'/'+folder+'/'+id+'.pdf';
 const payload={id,nome:label,categoria:category,ambito:'personale',visibilita:'proprietario',utente_id:a.id,persona_id:linkedPerson,percorso_storage:path,mime:'application/pdf',dimensione_bytes:bytes.length,caricato_da:a.id};
 await ok(service.from('documenti').insert(payload));if(upload)await ok(service.storage.from('sesto-documenti').upload(path,bytes,{contentType:'application/pdf'}));
 return {id,bytes,path,label};
}
async function cert(a,label,folder,offset,person=a.person){
 const d=await document(a,label,'Certificato medico',folder,person);
 const c=await ok(service.from('certificati_medici').insert({persona_id:person,documento_id:d.id,rilasciato_il:await date(-60),scade_il:await date(offset)}).select('id').single());
 await ok(service.from('certificati_medici').update({esito_verifica:'valido'}).eq('id',c.id));
 return {...d,cert:c.id};
}
const list=(a,table,id)=>ok(a.api.from(table).select('id').eq('id',id));
const scope=(a,id)=>ok(a.api.rpc('certificati_del_mio_corso',{p_edizione:id}));
async function login(page,a){
 await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(a.email);await page.locator('input[name=password]').fill(a.password);
 await page.getByRole('button',{name:'Accedi',exact:true}).click();
 await page.waitForURL(u=>u.origin===origin&&!['/','/accedi','/smista'].includes(u.pathname),{timeout:30000});
}
const snapshot=async()=>val("select jsonb_build_object('documenti',(select jsonb_agg(to_jsonb(d) order by id) from public.documenti d),'certificati',(select jsonb_agg(to_jsonb(c) order by id) from public.certificati_medici c),'notifiche',(select jsonb_agg(to_jsonb(n) order by id) from public.notifiche n),'objects',(select jsonb_agg(to_jsonb(o)-'last_accessed_at' order by id) from storage.objects o where bucket_id='sesto-documenti'))");
try{
 const admin=await account('amministratore','Residuo Admin'),staff=await account('segreteria','Residuo Staff'),owner=await account('socio','Residuo Titolare'),other=await account('socio','Residuo Estraneo');
 const linked=await document(owner,'ERR001A storico collegato','Collaudo','documenti');
 // First prove that the current guard does reject a new link-only record.
 const historical={persona_id:owner.person,documento_id:linked.id,rilasciato_il:await date(-60),scade_il:await date(45)};
 const rejected=await service.from('certificati_medici').insert(historical).select('id').single();
 assert.equal(rejected.error?.code,'23514');
 assert.equal(await val("select count(*)::int from public.certificati_medici where documento_id=$1",[linked.id]),0);
 // A historical anomaly cannot be created through the present-day API.
 // Populate precisely one synthetic preexisting record in this disposable local DB.
 // No application code, migration, production guard or grant is changed.
 // The trigger is disabled only within this locked fixture transaction and restored
 // before commit; a failure rolls the entire transaction back.
 const triggerState=()=>val("select tgenabled::text from pg_trigger where tgrelid='public.certificati_medici'::regclass and tgname='verifica_documento_medico' and tgfoid='public.controlla_certificato()'::regprocedure");
 assert.equal(await triggerState(),'O');
 let link;
 await db.query('BEGIN');
 try{
  await db.query('ALTER TABLE public.certificati_medici DISABLE TRIGGER verifica_documento_medico');
  link={id:await val("insert into public.certificati_medici(persona_id,documento_id,rilasciato_il,scade_il,esito_verifica,idoneita_verificata) values($1,$2,$3,$4,'in_attesa',false) returning id",[owner.person,linked.id,historical.rilasciato_il,historical.scade_il])};
  await db.query('ALTER TABLE public.certificati_medici ENABLE TRIGGER verifica_documento_medico');
  assert.equal(await triggerState(),'O');
  await db.query('COMMIT');
 }catch(error){await db.query('ROLLBACK');throw error;}
 assert.equal(await triggerState(),'O');
 // Independently check restored guard on another ordinary document.
 const probe=await document(owner,'ERR001A protected new link probe','Collaudo','documenti');
 const blocked=await service.from('certificati_medici').insert({...historical,documento_id:probe.id}).select('id').single();
 assert.equal(blocked.error?.code,'23514');
 console.log('PASS current medical-link guard rejects new invalid links before and after local historical fixture');
 const dal=await date(-1),al=await date(90);
 async function reserve(label,uploaded){
  const bytes=await pdf(label);
  const fingerprint=hash(Buffer.concat([Buffer.from(JSON.stringify(['medical-v1',owner.id,owner.person,dal,al,'pdf'])),bytes]));
  const contentKey=hash(Buffer.concat([Buffer.from(JSON.stringify(['medical-person-v2',owner.person.toLowerCase()])),bytes]));
  const path=owner.id+'/certificati/'+fingerprint+'.pdf';
  const payload={nome:'Certificato medico '+dal,categoria:'Certificato medico',ambito:'personale',visibilita:'proprietario',utente_id:owner.id,persona_id:owner.person,percorso_storage:path,impronta_invii_p0:contentKey,mime:'application/pdf',dimensione_bytes:bytes.length,caricato_da:owner.id};
  const id=await ok(service.rpc('riserva_documento_verificato_p0',{p_attore:owner.id,p_dati:payload}));
  if(uploaded)await ok(service.storage.from('sesto-documenti').upload(path,bytes,{contentType:'application/pdf'}));
  return {id,bytes,path,contentKey};
 }
 const existing=await reserve('ERR001A residual uploaded before finalization',true),missing=await reserve('ERR001A residual missing upload',false);
 await db.query("update public.stagioni set attiva=false where attiva");
 const season=await val("insert into public.stagioni(nome,dal,al,attiva) values($1,$2,$3,true) returning id",['ERR001A residual '+randomUUID(),await date(-30),await date(180)]);
 await db.query("insert into public.adesioni(persona_id,stagione_id,stato) values($1,$2,'attiva')",[owner.person,season]);
 assert.equal((await list(staff,'gest_elenco_documenti',linked.id)).length,1);
 const before=await snapshot();
 await db.query(await readFile(new URL('../docs/release/SEMPL_ERR001A_SANITARIA_CANDIDATE.sql',import.meta.url),'utf8'));
 assert.deepEqual(await snapshot(),before,'migration changed preexisting residual records');
 await expect.poll(async()=>{const r=await staff.api.from('gest_elenco_documenti').select('id').eq('id',linked.id);return !r.error&&r.data.length===0},{timeout:20000}).toBe(true);
 assert.equal((await list(owner,'gest_elenco_documenti',linked.id)).length,0);
 assert.equal((await list(owner,'stato_certificati',link.id)).length,1);
 assert.equal((await list(other,'documenti',linked.id)).length,0);
 const b=await chromium.launch();
 try{
  const ownerCtx=await b.newContext(),ownerPage=await ownerCtx.newPage();await login(ownerPage,owner);
  const adminCtx=await b.newContext(),adminPage=await adminCtx.newPage();await login(adminPage,admin);
  const recovery='/area-personale/certificato/recupero';
  await adminPage.goto(origin+'/documenti/recupero');await expect(adminPage).toHaveURL(origin+recovery);
  await expect(adminPage.getByRole('heading',{name:'Caricamenti da verificare',exact:true})).toBeVisible();
  for(const d of [existing,missing]){await expect(adminPage.getByText(d.id,{exact:true})).toBeVisible();assert.ok(!(await adminPage.locator('body').innerText()).includes(d.path));}
  await ownerPage.goto(origin+recovery);assert.notEqual(new URL(ownerPage.url()).pathname,recovery);
  const old=await ownerCtx.request.get(origin+medical+linked.id,{maxRedirects:0});assert.equal(old.status(),200);assert.deepEqual(await old.body(),linked.bytes);
  assert.equal((await ownerCtx.request.get(origin+'/documenti/'+linked.id,{maxRedirects:0})).status(),404);
  console.log('PASS ERR001A residual historical link-only classification and preserved bytes');
  const absent=await ownerCtx.request.get(origin+medical+missing.id,{maxRedirects:0});assert.equal(absent.status(),404);assert.match(absent.headers()['cache-control'],/no-store/);
  assert.deepEqual(await snapshot(),before,'failed read or recovery register changed records');
  console.log('PASS ERR001A residual unavailable file fails closed without data mutation');
  for(const d of [existing,missing]){
   await ownerPage.goto(origin+'/area-personale/certificato?persona='+owner.person);
   await ownerPage.locator('input[name=rilasciato_il]').fill(dal);await ownerPage.locator('input[name=scade_il]').fill(al);
   await ownerPage.locator('input[name=file]').setInputFiles({name:'qa-resume.pdf',mimeType:'application/pdf',buffer:d.bytes});
   await ownerPage.getByRole('button',{name:'Carica certificato',exact:true}).click();
   await expect(ownerPage.getByText('Documento ricevuto, in attesa di verifica amministrativa.')).toBeVisible({timeout:30000});
   const rows=await ok(service.from('documenti').select('id,impronta_invii_p0,percorso_storage').eq('persona_id',owner.person).eq('impronta_invii_p0',d.contentKey));
   assert.deepEqual(rows,[{id:d.id,impronta_invii_p0:d.contentKey,percorso_storage:d.path}]);
   const certs=await ok(service.from('certificati_medici').select('id,documento_id,rilasciato_il,scade_il').eq('documento_id',d.id));
   assert.equal(certs.length,1);assert.equal(certs[0].rilasciato_il,dal);assert.equal(certs[0].scade_il,al);
   const recovered=await ownerCtx.request.get(origin+medical+d.id,{maxRedirects:0});assert.equal(recovered.status(),200);assert.deepEqual(await recovered.body(),d.bytes);
   await adminPage.reload();await expect(adminPage.getByText(d.id,{exact:true})).toHaveCount(0);
  }
  console.log('PASS ERR001A residual actual recovery with/without existing bytes, original reservation IDs, no duplicates, registry cleared');
  await adminCtx.close();await ownerCtx.close();
 }finally{await b.close();}
}finally{await db.end();}
