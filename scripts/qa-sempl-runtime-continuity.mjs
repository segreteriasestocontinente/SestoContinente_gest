import assert from 'node:assert/strict';
import {randomUUID,createHash,createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {createClient} from '@supabase/supabase-js';
import {PDFDocument} from 'pdf-lib';
import pg from 'pg';
const require=createRequire(import.meta.url),ts=require('typescript');
const e=process.env,origin='http://127.0.0.1:3314',root='/organi-sociali/cda-v14',endpoint=new URL(e.NEXT_PUBLIC_SUPABASE_URL),dbUrl=new URL(e.QA_DB_URL);
assert.equal(e.QA_ISOLATED_ENV,'true');assert.equal(e.MEMBER_QA_LOCAL_ONLY,'1');
assert.equal(e.SC_STRUCTURAL_RPC+'/'+e.SC_STRUCTURAL_RPC_RELEASE,'false/false');
assert.ok(['127.0.0.1','localhost'].includes(endpoint.hostname)&&endpoint.port==='54321');
assert.ok(['127.0.0.1','localhost'].includes(dbUrl.hostname)&&dbUrl.port==='54322');
assert.equal(e.EMAIL_AUTOMATIC_NOTIFICATIONS,'false');assert.equal(e.SESTO_EMAIL_MODE,'simulate');
assert.match(e.CDA_V14_RENDER_KEY,/^[a-f0-9]{64}$/);assert.equal(e.CDA_V14_BETA,'1');
const db=new pg.Client({connectionString:dbUrl.href});await db.connect();
const client=key=>createClient(endpoint.href,key,{auth:{persistSession:false,autoRefreshToken:false}});
const service=client(e.SUPABASE_SERVICE_ROLE_KEY),anonymous=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
const ok=async p=>{const r=await p;if(r.error)throw Error('Local QA operation: '+(r.error.code??r.error.name)+' '+r.error.message);return r.data;};
const denied=async(p,label)=>{const r=await p;assert.ok(r.error,label+' unexpectedly succeeded');};
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const rpc=(api,op,args={})=>api.rpc('cda_beta',{p_op:op,p_args:args});
const docs=(api,op,args={})=>api.rpc('cda_beta_documenti',{p_op:op,p_args:args});
const sha=b=>createHash('sha256').update(b).digest('hex');
const hmac=parts=>createHmac('sha256',Buffer.from(e.CDA_V14_RENDER_KEY,'hex')).update(parts.join('|'),'utf8').digest('hex');
const source=readFileSync(new URL('../lib/cda-beta-docs.ts',import.meta.url),'utf8');
const lib={};new Function('exports','require',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText)(lib,require);
async function account(role,tag,linked=true){
 const email='err003-'+randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID(),{user}=await ok(service.auth.admin.createUser({email,password,email_confirm:true}));
 const api=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
 let person=null;
 if(linked){person=await val("insert into public.persone(nome,cognome,data_nascita,luogo_nascita,indirizzo,cap,comune) values('QA',$1,'1980-01-01','Modena','Via QA','41100','Modena') returning id",[tag]);
 await db.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'titolare')",[user.id,person]);}
 if(role)await db.query('insert into public.ruoli_utente(utente_id,ruolo) values($1,$2)',[user.id,role]);
 await ok(api.auth.signInWithPassword({email,password}));
 return {user,person,api,email,password};
}
async function applicant(staff,tag,testMode=false){
 const a=await account(null,'applicant '+tag,false),surname='QA-ERR003-'+tag+'-'+randomUUID().slice(0,8);
 const r=await db.query("insert into public.richieste(utente_id,stato,nome,cognome,data_nascita,luogo_nascita,indirizzo,cap,comune,telefono,presa_visione,informativa_versione,flag_statuto,flag_privacy,versione_statuto,versione_privacy,inviata_il) values($1,'inviata','Mario',$2,'1990-01-01','Modena','Via sintetica originale','41100','Modena','0000000000',true,$3,true,true,$3,$3,now()-interval '2 days') returning id,modificato_il::text as modified",[a.user.id,surname,testMode?'TEST-COLLAUDO-1':'2024']);
 const q=r.rows[0];
 const receipt=await ok(staff.api.rpc('decidi_domanda_sempl',{p_id:q.id,p_stato:'inviata',p_modificato:q.modified,p_esito:'approvata',p_messaggio:'',p_nota:'QA synthetic approval',p_conferma:true,p_persona:null,p_richiesta:randomUUID()}));
 return {...a,request:q.id,adhesion:receipt.adesione_id,person:receipt.persona_id,surname};
}


const {chromium,expect}=await import('@playwright/test');
const mode=process.argv[2],fixture=join(e.QA_WORK_DIR,'runtime-continuity.json');
const today=await val("select (now() at time zone 'Europe/Rome')::date::text");
const tables=['public.persone','public.richieste','public.adesioni','public.cda_verbali','public.cda_adesioni','public.cda_deliberazioni','public.cda_esiti_domande','public.qualifiche_associative','public.provenienza_adesioni','public.eventi_qualifica_associativa','cda14_private.documenti_versioni','cda14_private.documenti_impronte','cda14_private.file_beta','cda14_private.conferme_beta','cda14_private.copie_beta','cda14_private.pubblicazioni_beta','cda14_private.registro_esiti_effettivi','public.documenti','public.certificati_medici','public.notifiche','storage.objects'];
const snapshot=async()=>Object.fromEntries(await Promise.all(tables.map(async t=>[t,await val("select encode(sha256(convert_to(coalesce(jsonb_agg(x order by x::text),'[]'::jsonb)::text,'UTF8')),'hex') from (select to_jsonb(z)"+(t==='storage.objects'?"-'last_accessed_at'":"")+" x from "+t+" z) q")])));
const credentials=a=>({email:a.email,password:a.password,person:a.person,user:a.user.id});
async function signedIn(a){const api=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);await ok(api.auth.signInWithPassword({email:a.email,password:a.password}));return api;}
async function login(page,a){await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(a.email);await page.locator('input[name=password]').fill(a.password);await page.getByRole('button',{name:'Accedi',exact:true}).click();await page.waitForURL(u=>u.origin===origin&&!['/','/accedi','/smista'].includes(u.pathname),{timeout:30000});}
const originalBytes=async(api,v,fmt)=>Buffer.from((await ok(docs(api,'leggi_originale',{id:v,formato:fmt}))).bytes,'base64');
async function runtimeRead(f){
 const browser=await chromium.launch();
 try{
  const owner=await browser.newContext(),ownerPage=await owner.newPage();await login(ownerPage,f.owner);
  const staff=await browser.newContext(),staffPage=await staff.newPage();await login(staffPage,f.staff);
  const medical=await owner.request.get(origin+'/area-personale/certificato/documento/'+f.medical,{maxRedirects:0});
  assert.equal(medical.status(),200);assert.equal(sha(await medical.body()),f.medicalHash);assert.match(medical.headers()['cache-control'],/no-store/);
  assert.equal((await owner.request.get(origin+'/documenti/'+f.medical,{maxRedirects:0})).status(),404);
  await staffPage.goto(origin+root+'?tab=sedute&id='+f.sid);
  assert.equal(new URL(staffPage.url()).pathname,root);
  await expect(staffPage.getByRole('heading',{level:1}).first()).toBeVisible();
  const draft=await staff.request.get(origin+root+'/documento?id='+f.sid+'&formato=pdf',{maxRedirects:0});
  assert.equal(draft.status(),200);assert.match(draft.headers()['content-type'],/application\/pdf/);assert.ok((await PDFDocument.load(await draft.body())).getPageCount()>0);
 }finally{await browser.close();}
}
try{
 if(mode==='prepare'){
  const staff=await account('segreteria','Staff continuity'),owner=await account('socio','Owner continuity'),outsider=await account('socio','Outsider continuity');
  await db.query('update public.stagioni set attiva=false where attiva');
  const season=await val("insert into public.stagioni(nome,dal,al,attiva) values($1,current_date-30,current_date+90,true) returning id",['QA continuity '+randomUUID()]);
  await db.query("insert into public.adesioni(persona_id,stagione_id,stato) values($1,$2,'attiva')",[owner.person,season]);
  const councillors=[];
  for(let i=0;i<3;i++){const c=await account('consigliere_cda','Councillor '+i);councillors.push(c);
   c.mandate=(await ok(rpc(staff.api,'crea_mandato',{persona_id:c.person,dal:today,al:await val("select (current_date+interval '1 year')::date::text"),atto_ref:'Mandato QA'}))).id;}
  for(const [i,role] of [[0,'presidente'],[1,'segretario']])await ok(rpc(staff.api,'crea_carica',{persona_id:councillors[i].person,carica:role,mandato_id:councillors[i].mandate,dal:today,al:await val("select (current_date+interval '1 year')::date::text"),atto_ref:'Carica QA'}));
  await db.query("insert into cda14_private.renderer_key_beta(id,secret) values(true,decode($1,'hex'))",[e.CDA_V14_RENDER_KEY]);
  const admitted=await applicant(staff,'CONT-ADMITTED'),pending=await applicant(staff,'CONT-PENDING');
  const sid=(await ok(rpc(staff.api,'crea_seduta',{data_seduta:today,modalita:'presenza',luogo:'Sede QA',periodo_dal:'',periodo_al:'',eletti:3,verifica_ref:'Assetto QA documentato'}))).id;
  const q=await ok(rpc(staff.api,'coda_ammissioni',{page:1,seduta_id:sid}));
  const selection=q.items.filter(x=>x.id===admitted.adhesion).map(x=>({id:x.id,richiesta_id:x.richiesta_id,impronta:x.impronta}));
  assert.equal(selection.length,1);
  await ok(rpc(staff.api,'riserva_ammissioni',{seduta_id:sid,elenco:selection,conferma:true}));
  await ok(rpc(staff.api,'salva_presenze',{id:sid,presenze:councillors.map((x,i)=>({persona_id:x.person,presenza:'presente',presiede:i===0,verbalizza:i===1}))}));
  await ok(rpc(staff.api,'apri_seduta',{id:sid,ora:'18:00'}));
  const votes=Object.fromEntries(councillors.map(x=>[x.person,'favorevole']));
  await ok(rpc(staff.api,'delibera',{seduta_id:sid,operazione_id:randomUUID(),esiti:[{adesione_id:admitted.adhesion,esito:'ammessa',motivazione:'',voti:votes}],modo:'seduta_gia_avvenuta',atto_ref:'Riferimento verbale QA effettivo',conferma:true}));
  await ok(rpc(staff.api,'chiudi_seduta',{id:sid,ora:'19:00'}));
  const v=await ok(docs(staff.api,'prenota',{id:randomUUID(),seduta_id:sid,precedente_id:'',nota:''}));assert.equal(v.modello_sha256,lib.REFINED_MODEL_HASH);
  const pair=await lib.renderCdaPair(v.fonte,{kind:'versione',version:v.versione,sourceHash:v.fonte_sha256,rendererHash:v.modello_sha256});
  await ok(docs(staff.api,'registra',{id:v.id,pdf:pair.pdf.toString('base64'),docx:pair.docx.toString('base64'),proof:hmac(['cda-beta-pair-v1',v.id,v.fonte_sha256,v.modello_sha256,sha(pair.docx),sha(pair.pdf)])}));
  await ok(docs(councillors[0].api,'conferma',{id:v.id,sha256:sha(pair.pdf),accetto:true}));
  const med=await PDFDocument.create();med.addPage().drawText('Synthetic continuity certificate');const bytes=Buffer.from(await med.save()),id=randomUUID(),path=owner.user.id+'/certificati/'+id+'.pdf';
  await ok(service.from('documenti').insert({id,nome:'QA continuity certificate',categoria:'Certificato medico',ambito:'personale',visibilita:'proprietario',utente_id:owner.user.id,persona_id:owner.person,percorso_storage:path,mime:'application/pdf',dimensione_bytes:bytes.length,caricato_da:owner.user.id}));
  await ok(service.storage.from('sesto-documenti').upload(path,bytes,{contentType:'application/pdf'}));
  const cert=await ok(service.from('certificati_medici').insert({persona_id:owner.person,documento_id:id,rilasciato_il:await val("select (current_date-1)::text"),scade_il:await val("select (current_date+60)::text")}).select('id').single());
  const f={staff:credentials(staff),owner:credentials(owner),outsider:credentials(outsider),sid,v:v.id,pdfHash:sha(pair.pdf),docxHash:sha(pair.docx),medical:id,medicalHash:sha(bytes),cert:cert.id,pending:pending.adhesion};
  await runtimeRead(f);
  assert.equal(await val("select stato::text from public.adesioni where id=$1",[pending.adhesion]),'da_perfezionare');
  f.before=await snapshot();
  await db.query('select cda14_private.imposta_arresto_lab(true)');assert.equal(await val('select nuove_scritture from cda14_private.stato_operativo_lab where id'),false);
  assert.deepEqual(await snapshot(),f.before);
  await writeFile(fixture,JSON.stringify(f),{mode:0o600});
  console.log('PASS populated synthetic state and authenticated compatible runtime before interruption');
 }else if(mode==='verify'){
  const f=JSON.parse(await readFile(fixture,'utf8')),staff=await signedIn(f.staff),outsider=await signedIn(f.outsider);
  assert.equal(await val('select nuove_scritture from cda14_private.stato_operativo_lab where id'),false);
  assert.deepEqual(await snapshot(),f.before,'runtime interruption modified persisted state');
  assert.equal(sha(await originalBytes(staff,f.v,'pdf')),f.pdfHash);assert.equal(sha(await originalBytes(staff,f.v,'docx')),f.docxHash);
  await denied(docs(outsider,'leggi_originale',{id:f.v,formato:'pdf'}),'outsider v3 original');
  await denied(docs(staff,'prenota',{id:randomUUID(),seduta_id:f.sid,precedente_id:f.v,nota:'must be frozen'}),'new version during restart recovery');
  await denied(rpc(staff,'crea_seduta',{data_seduta:today,modalita:'presenza',luogo:'QA',eletti:3,verifica_ref:'must be frozen'}),'new session during restart recovery');
  const rejected=await staff.from('adesioni').update({stato:'attiva'}).eq('id',f.pending).select('id');
  assert.equal(rejected.error?.code,'P3915');
  await runtimeRead(f);
  assert.deepEqual(await snapshot(),f.before,'recovery read or denied write changed persisted records');
  await db.query('select cda14_private.imposta_arresto_lab(false)');assert.equal(await val('select nuove_scritture from cda14_private.stato_operativo_lab where id'),true);
  assert.deepEqual(await snapshot(),f.before,'reopening modified persisted records');
  console.log('PASS integrated compatible runtime restart: v3 originals, medical bytes, pending adhesion guard, frozen CdA writes, unchanged persisted records, safe reopen');
 }else throw Error('Explicit prepare or verify required');
}finally{await db.end();}
