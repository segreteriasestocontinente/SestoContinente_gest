// Four residual criteria only. Disposable synthetic database; no timing benchmark.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createClient} from '@supabase/supabase-js';
import pg from 'pg';
import {PDFDocument} from 'pdf-lib';
import {execFileSync} from 'node:child_process';
const e=process.env,mode=process.argv[2],url=new URL(e.NEXT_PUBLIC_SUPABASE_URL),dbUrl=new URL(e.QA_DB_URL);
assert.equal(e.QA_ISOLATED_ENV,'true');assert.equal(e.MEMBER_QA_LOCAL_ONLY,'1');
assert.equal(e.SC_STRUCTURAL_RPC+'/'+e.SC_STRUCTURAL_RPC_RELEASE,'false/false');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname)&&url.port==='54321'&&['127.0.0.1','localhost'].includes(dbUrl.hostname)&&dbUrl.port==='54322');
const db=new pg.Client({connectionString:dbUrl.href});await db.connect();
const client=key=>createClient(url.href,key,{auth:{persistSession:false,autoRefreshToken:false}}),service=client(e.SUPABASE_SERVICE_ROLE_KEY);
const ok=async p=>{const r=await p;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data;};
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const file=join(e.QA_WORK_DIR,'sempl005006-fixture.json');
const f=JSON.parse(await readFile(join(e.QA_WORK_DIR,'sempl008-fixture.json'),'utf8'));
async function login(account){const api=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);await ok(api.auth.signInWithPassword({email:account.email,password:account.password}));return api;}
async function person(tag){const id=randomUUID();await db.query("insert into public.persone(id,nome,cognome,data_nascita) values($1,'QA SEMPL',$2,'1990-01-01')",[id,tag+' '+id]);return id;}
const adhesion=async(person,season,state='da_perfezionare',verbale=null)=>val("insert into public.adesioni(persona_id,stagione_id,stato,verbale_cda_id) values($1,$2,$3,$4) returning id",[person,season,state,verbale]);
const readRow=id=>val("select to_jsonb(a) from public.adesioni a where id=$1",[id]);
async function unrelated(person){
 return val("select jsonb_build_object('persona',(select to_jsonb(p) from public.persone p where p.id=$1),'tesseramenti',(select jsonb_agg(to_jsonb(t) order by t.id) from public.tesseramenti t join public.adesioni a on a.id=t.adesione_id where a.persona_id=$1),'quote',(select jsonb_agg(to_jsonb(q) order by q.id) from public.quote_associative q where q.persona_id=$1),'pagamenti',(select jsonb_agg(to_jsonb(p) order by p.id) from public.pagamenti p where p.persona_id=$1),'certificati',(select jsonb_agg(to_jsonb(c) order by c.id) from public.certificati_medici c where c.persona_id=$1),'brevetti',(select jsonb_agg(to_jsonb(b) order by b.id) from public.brevetti_allievi b where b.persona_id=$1),'documenti',(select jsonb_agg(to_jsonb(d) order by d.id) from public.documenti d where d.persona_id=$1),'richieste',(select jsonb_agg(to_jsonb(r) order by r.id) from public.richieste r where r.persona_id=$1))",[person]);
}
async function linkedSnapshot(){
 const body=await val("select jsonb_build_object('adesione',(select to_jsonb(a)-'revisione_sempl' from public.adesioni a where a.id=$1),'tesseramenti',(select jsonb_agg(to_jsonb(t) order by t.id) from public.tesseramenti t where t.adesione_id=$1),'quote',(select jsonb_agg(to_jsonb(q) order by q.id) from public.quote_associative q where q.persona_id=$2 and q.stagione_id=$3),'pagamenti',(select jsonb_agg(to_jsonb(p) order by p.id) from public.pagamenti p where p.persona_id=$2),'iscrizioni',(select jsonb_agg(to_jsonb(i) order by i.id) from public.iscrizioni_corsi i where i.persona_id=$2),'documenti',(select jsonb_agg(to_jsonb(d) order by d.id) from public.documenti d where d.persona_id=$2))",[f.linked,f.accounts.socio.person,f.season]);
 const blob=await ok(service.storage.from('sesto-documenti').download(f.docPath));
 return {body,hash:createHash('sha256').update(Buffer.from(await blob.arrayBuffer())).digest('hex')};
}



const origin='http://127.0.0.1:3314',baseline='http://127.0.0.1:3315',detail=id=>'/gestionale/richieste/'+id;
const {chromium,webkit,expect}=await import('@playwright/test');
async function session(engine,viewport,host,role){
 const browser=await engine.launch(),context=await browser.newContext({viewport}),page=await context.newPage();
 try{
  await page.goto(host+'/accedi');await page.locator('input[name=email]').first().fill(f.accounts[role].email);await page.locator('input[name=password]').fill(f.accounts[role].password);
  await page.getByRole('button',{name:'Accedi',exact:true}).click();
  await page.waitForURL(u=>u.origin===host&&!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});return {browser,context,page};
 }catch(e){await browser.close();throw e;}
}
async function fixture(tag,{state='inviata',existing=false,valid=true}={}){
 const email=randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID();
 const {user}=await ok(service.auth.admin.createUser({email,password,email_confirm:true}));
 const surname='Collaudo '+randomUUID().slice(0,8),name='Mario',request=randomUUID();
 const cf=existing?'QATEST90A01H50'+tag+'X':null;
 let personId=null,adhesionId=null;
 if(existing){
  personId=await val("insert into public.persone(nome,cognome,data_nascita,codice_fiscale,email) values($1,$2,'1990-01-01',$3,$4) returning id",[name,surname,cf,email]);
  adhesionId=await adhesion(personId,f.season,'da_perfezionare');
 }
 const insert=()=>db.query("insert into public.richieste(id,utente_id,stato,nome,cognome,data_nascita,luogo_nascita,codice_fiscale,indirizzo,cap,comune,telefono,presa_visione,informativa_versione,flag_statuto,flag_privacy,versione_statuto,versione_privacy,inviata_il) values($1,$2,$3,$4,$5,'1990-01-01','Reggio Emilia',$6,'Via QA','42100','Reggio Emilia','000',$7,'QA',$7,$7,'QA','QA',now())",[request,user.id,state,name,surname,cf,valid]);
 if(valid){await insert();}
 else {
  // A new invalid submission MUST be rejected by the real guard. Only then
  // reconstruct a pre-v12 historical row in the disposable local database.
  await assert.rejects(insert(),err=>err.code==='P0001'&&/Dichiarazioni Statuto \/ informativa obbligatorie/.test(err.message));
  assert.equal(await val("select count(*)::int from public.richieste where id=$1",[request]),0);
  assert.equal(await val("select tgenabled::text from pg_trigger where tgrelid='public.richieste'::regclass and tgname='dichiarazioni_obbligatorie_v12'"),'O');
  await db.query('BEGIN');
  try{
   await db.query('ALTER TABLE public.richieste DISABLE TRIGGER dichiarazioni_obbligatorie_v12');
   await insert();
   await db.query('ALTER TABLE public.richieste ENABLE TRIGGER dichiarazioni_obbligatorie_v12');
   await db.query('COMMIT');
  }catch(err){await db.query('ROLLBACK');throw err;}
  assert.equal(await val("select tgenabled::text from pg_trigger where tgrelid='public.richieste'::regclass and tgname='dichiarazioni_obbligatorie_v12'"),'O');
  assert.equal(await val("select flag_statuto is false and flag_privacy is false from public.richieste where id=$1",[request]),true);
  console.log('PASS new invalid submission rejected; synthetic pre-v12 row restored with declarations guard enabled before all approval tests');
 }
 const row=await val("select jsonb_build_object('id',id,'stato',stato,'modificato_il',modificato_il) from public.richieste where id=$1",[request]);
 return {request,personId,adhesionId,row,email,password,user:user.id,name,surname};
}
const args=(x,changes={})=>({p_id:x.request,p_stato:x.row.stato,p_modificato:x.row.modificato_il,p_esito:'approvata',p_messaggio:null,p_nota:null,p_conferma:true,p_persona:x.personId,p_richiesta:randomUUID(),...changes});
const rpc=(api,data)=>api.rpc('decidi_domanda_sempl',data);
async function events(x){return (await db.query('select evento,attore_id from public.eventi_pratica where richiesta_id=$1 order by id',[x.request])).rows;}
async function position(id){
 return val("select jsonb_build_object('adesioni',(select jsonb_agg(to_jsonb(a) order by a.id) from public.adesioni a where a.persona_id=$1),'tesseramenti',(select count(*) from public.tesseramenti t join public.adesioni a on a.id=t.adesione_id where a.persona_id=$1),'pagamenti',(select count(*) from public.pagamenti where persona_id=$1),'quote',(select count(*) from public.quote_associative where persona_id=$1))",[id]);
}
const findings=[];
async function check(id,fn){
 try{await fn();findings.push({id,status:'PASS'});console.log(JSON.stringify({type:'SEMPL_A_RESIDUAL',id,status:'PASS'}));}
 catch(err){const message=String(err?.message??err).split('\n').slice(0,4).join(' ').slice(0,350);findings.push({id,status:'FAIL_OR_INCONCLUSIVE',message});console.log(JSON.stringify({type:'SEMPL_A_RESIDUAL',id,status:'FAIL_OR_INCONCLUSIVE',message}));}
}
const rejectWrite=async(result,read,before,label)=>{
 const after=await read();
 const unchanged=JSON.stringify(after)===JSON.stringify(before);
 console.log(JSON.stringify({type:'SEMPL_A_LEGACY_WRITE',label,error:result.error?.code??null,unchanged,returnedRows:Array.isArray(result.data)?result.data.length:null,state:after?.stato??null}));
 assert.deepEqual(after,before,label+': persisted row changed');
 assert.ok(result.error||Array.isArray(result.data)&&result.data.length===0,label+': expected rejection');
};
const practice=id=>val("select to_jsonb(r) from public.richieste r where id=$1",[id]);
const legacyArgs=(x,confirm=true)=>({p_id:x.request,p_esito:'approvata',p_messaggio:null,p_nota_interna:null,p_verifiche_confermate:confirm});
const legacy=(api,x,confirm=true)=>api.rpc('valuta_domanda',legacyArgs(x,confirm));
const legacyLink=(api,x,confirm=true)=>api.rpc('collega_anagrafica_e_approva',{p_id:x.request,p_persona:x.personId,p_verifiche_confermate:confirm,p_nota_interna:'QA verifica esplicita sintetica'});
async function side(x){
 return val("select jsonb_build_object('person_count',(select count(*) from public.persone where nome=$2 and cognome=$3),'links',(select jsonb_agg(to_jsonb(c) order by c.persona_id) from public.collegamenti_persone c where c.utente_id=$1),'roles',(select jsonb_agg(to_jsonb(r) order by r.ruolo) from public.ruoli_utente r where r.utente_id=$1),'memberships',(select jsonb_agg(to_jsonb(a) order by a.id) from public.adesioni a join public.persone p on p.id=a.persona_id where p.nome=$2 and p.cognome=$3),'events',(select jsonb_agg(to_jsonb(e) order by e.id) from public.eventi_pratica e where e.richiesta_id=$4))",[x.user,x.name,x.surname,x.request]);
}
async function denyLegacy(api,x,operation,label){
 const before=await practice(x.request),linked=await side(x);
 const result=await operation(api,x);
 console.log(JSON.stringify({type:'SEMPL_A_LEGACY_APPROVAL',label,error:result.error?.code??null,state:(await practice(x.request)).stato}));
 assert.ok(result.error,label+' unexpectedly succeeded');
 assert.deepEqual(await practice(x.request),before);assert.deepEqual(await side(x),linked);
}
try{
 assert.deepEqual(await linkedSnapshot(),f.before);
 const staff=await login(f.accounts.segreteria),admin=await login(f.accounts.amministratore),instructor=await login(f.accounts.istruttore),member=await login(f.accounts.socio),anon=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
 if(!['guard-residual','compat-residual','save-residual'].includes(mode)){
 await check('002.C04-legacy-invalid-declarations',async()=>{
  const x=await fixture('1',{state:'in_verifica',valid:false});
  await denyLegacy(staff,x,legacy,'legacy fresh approval invalid declarations');
 });
 await check('002.C04-legacy-link-invalid-declarations',async()=>{
  const x=await fixture('2',{state:'in_verifica',existing:true,valid:false});
  await denyLegacy(staff,x,legacyLink,'legacy existing link invalid declarations');
 });
 await check('002.C04-legacy-confirmation-and-role',async()=>{
  const x=await fixture('3',{state:'in_verifica'});
  await denyLegacy(staff,x,(api,y)=>legacy(api,y,false),'legacy fresh confirmation absent');
  for(const api of [instructor,member,anon])await denyLegacy(api,x,legacy,'legacy nonstaff');
  const y=await fixture('4',{state:'in_verifica',existing:true});
  await denyLegacy(staff,y,(api,z)=>legacyLink(api,z,false),'legacy link confirmation absent');
 });
 await check('002.C04-direct-approval',async()=>{
  const x=await fixture('5',{state:'in_verifica'}),before=await practice(x.request),links=await side(x);
  await rejectWrite(await staff.from('richieste').update({stato:'approvata'}).eq('id',x.request).select('id'),()=>practice(x.request),before,'direct staff request approval');
  assert.deepEqual(await side(x),links);
 });
 await check('002.C04-legacy-active-season',async()=>{
  const x=await fixture('6',{state:'in_verifica'});
  await db.query('update public.stagioni set attiva=false where id=$1',[f.season]);
  try{await denyLegacy(staff,x,legacy,'legacy approval without active season');}
  finally{await db.query('update public.stagioni set attiva=true where id=$1',[f.season]);}
 });
 await check('compat-legacy-valid-approval',async()=>{
  const x=await fixture('7',{state:'in_verifica'});
  await ok(legacy(staff,x));const r=await practice(x.request);
  assert.equal(r.stato,'approvata');assert.ok(r.persona_id);
  const p=await position(r.persona_id);assert.equal(p.adesioni.length,1);assert.equal(p.adesioni[0].stato,'da_perfezionare');assert.equal(p.tesseramenti,0);assert.equal(p.pagamenti,0);
  const y=await fixture('8',{state:'in_verifica',existing:true});
  const old=await position(y.personId);await ok(legacyLink(staff,y));
  assert.equal((await practice(y.request)).persona_id,y.personId);assert.deepEqual(await position(y.personId),old);
 });
 }
 if(!['compat-residual','save-residual'].includes(mode)){
 await check('005.C04-direct-activation-without-confirmation',async()=>{
  const p=await person('legacy pending'),id=await adhesion(p,f.season),before=await readRow(id);
  await rejectWrite(await staff.from('adesioni').update({stato:'attiva'}).eq('id',id).select('id'),()=>readRow(id),before,'direct staff activation without confirmation');
 });
 await check('005.C04-direct-active-insert',async()=>{
  const p=await person('legacy insert');
  const r=await staff.from('adesioni').insert({persona_id:p,stagione_id:f.season,stato:'attiva'}).select('id');
  const persisted=await val('select count(*)::int from public.adesioni where persona_id=$1',[p]);
  console.log(JSON.stringify({type:'SEMPL_A_LEGACY_WRITE',label:'direct active insert',error:r.error?.code??null,persisted}));
  assert.equal(persisted,0,'Direct active insertion bypasses explicit confirmation');
  assert.ok(r.error||!r.data?.length);
 });
 await check('005.C04-direct-pending-board-activation',async()=>{
  const p=await person('legacy board'),id=await adhesion(p,f.season);
  const boardId=await val("insert into public.cda_verbali(data_consiglio,oggetto,tipo,stato,percorso_docx,creato_da) values(current_date,'QA sintetica','Approvazione Adesioni Soci','in_approvazione',$1,$2) returning id",['qa/'+randomUUID()+'.docx',f.accounts.amministratore.user]);
  await db.query('insert into public.cda_adesioni(verbale_id,adesione_id) values($1,$2)',[boardId,id]);
  const before=await readRow(id);
  await rejectWrite(await admin.from('adesioni').update({stato:'attiva'}).eq('id',id).select('id'),()=>readRow(id),before,'direct activation while board pending');
 });
 await check('005.C04-direct-role-boundaries',async()=>{
  const p=await person('legacy role'),id=await adhesion(p,f.season),before=await readRow(id);
  for(const api of [instructor,member,anon])await rejectWrite(await api.from('adesioni').update({stato:'attiva'}).eq('id',id).select('id'),()=>readRow(id),before,'nonstaff direct activation');
 });
 }
 if(mode!=='save-residual')await check('compat-guard-guided-and-board',async()=>{
  // Positive paths are necessary to verify the new guard, not a repetition of the old approval suite.
  const p=await person('guard guided'),id=await adhesion(p,f.season);
  const guided=(confirm,request=randomUUID())=>staff.rpc('transizione_adesione_sempl',{p_tipo:'attiva',p_persona:p,p_stagione:f.season,p_id:id,p_revisione:1,p_conferma:confirm,p_richiesta:request});
  const old=await readRow(id);assert.equal((await guided(false)).error?.code,'P3910');assert.deepEqual(await readRow(id),old);
  const req=randomUUID(),done=await ok(guided(true,req));assert.equal(done.id,id);assert.equal(done.stato,'attiva');
  assert.equal((await readRow(id)).stato,'attiva');
  assert.equal((await ok(guided(true,req))).ripetizione,true);
  // Ordinary legacy note edits (even on active records) and pending creation remain possible.
  await ok(staff.from('adesioni').update({stato:'attiva',note:'QA nota legittima'}).eq('id',id).select('id').single());
  assert.equal((await readRow(id)).note,'QA nota legittima');
  const pending=await person('guard pending'),pendingId=await ok(staff.from('adesioni').insert({persona_id:pending,stagione_id:f.season,stato:'da_perfezionare'}).select('id').single());
  assert.equal((await readRow(pendingId.id)).stato,'da_perfezionare');
  console.log('PASS guard guided activation, confirmation, idempotent retry, ordinary note and pending insert');
  const boardPerson=await person('guard board voter');
  const email=randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID();
  const {user}=await ok(service.auth.admin.createUser({email,password,email_confirm:true}));
  await db.query("insert into public.ruoli_utente(utente_id,ruolo) values($1,'consigliere_cda')",[user.id]);
  await db.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'titolare')",[user.id,boardPerson]);
  await db.query("insert into public.cda_componenti(persona_id,carica,dal,al) values($1,'Presidente',current_date-1,(current_date-1+interval '4 years')::date)",[boardPerson]);
  const board=await login({email,password}),candidatePerson=await person('guard board membership'),candidateId=await adhesion(candidatePerson,f.season);
  const docPath='qa/'+randomUUID()+'.docx';
  // A real minimal OOXML document, generated locally using the standard library.
  const word=execFileSync('python3',['-c',`import io,sys,zipfile
b=io.BytesIO()
with zipfile.ZipFile(b,'w',zipfile.ZIP_DEFLATED) as z:
 z.writestr('[Content_Types].xml','<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
 z.writestr('_rels/.rels','<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
 z.writestr('word/document.xml','<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Verbale sintetico QA</w:t></w:r></w:p></w:body></w:document>')
sys.stdout.buffer.write(b.getvalue())`]);
  await ok(staff.storage.from('sesto-cda').upload(docPath,word,{contentType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}));
  const minutes=await val("insert into public.cda_verbali(data_consiglio,oggetto,tipo,stato,percorso_docx,creato_da) values(current_date,'QA guard delibera','Approvazione Adesioni Soci','bozza',$1,$2) returning id",[docPath,f.accounts.amministratore.user]);
  await ok(staff.rpc('prepara_verbale_cda',{p_verbale:minutes,p_adesioni:[candidateId]}));
  const pendingRow=await readRow(candidateId);
  assert.equal((await staff.rpc('transizione_adesione_sempl',{p_tipo:'attiva',p_persona:candidatePerson,p_stagione:f.season,p_id:candidateId,p_revisione:pendingRow.revisione_sempl,p_conferma:true,p_richiesta:randomUUID()})).error?.code,'P3913');
  assert.deepEqual(await readRow(candidateId),pendingRow);
  // The old RPC is intentionally revoked in patch 0019. Never grant it.
  assert.equal((await board.rpc('vota_verbale_cda',{p_verbale:minutes})).error?.code,'42501');
  assert.ok((await board.rpc('approva_versione_cda',{p_verbale:minutes,p_docx:docPath})).error,'Approval without document read must fail');
  assert.equal(await val('select count(*)::int from public.cda_voti where verbale_id=$1',[minutes]),0);
  f.accounts.qaBoard={email,password};
  const view=await session(chromium,{width:1440,height:1000},origin,'qaBoard');
  try{
   const response=await view.page.request.get(origin+'/organi-sociali/documento/'+minutes+'?tipo=docx',{maxRedirects:0});
   assert.equal(response.status(),200,'Authenticated document read must succeed');
   assert.equal(createHash('sha256').update(await response.body()).digest('hex'),createHash('sha256').update(word).digest('hex'));
   assert.equal(await val('select count(*)::int from public.cda_letture where verbale_id=$1 and utente_id=$2 and percorso_docx=$3',[minutes,user.id,docPath]),1);
  }finally{await view.browser.close();delete f.accounts.qaBoard;}
  assert.equal(await ok(board.rpc('approva_versione_cda',{p_verbale:minutes,p_docx:docPath})),true);
  console.log('PASS legacy revoked vote denied; approval before read denied; actual authenticated document route records reading; authorized version vote accepted');
  const pdf=await PDFDocument.create();pdf.addPage();const bytes=Buffer.from(await pdf.save()),pdfPath=minutes+'/definitivo.pdf';
  await ok(board.storage.from('sesto-cda').upload(pdfPath,bytes,{contentType:'application/pdf'}));
  await ok(board.rpc('finalizza_verbale_cda',{p_verbale:minutes,p_percorso_pdf:pdfPath}));
  const approved=await readRow(candidateId);assert.equal(approved.stato,'attiva');assert.equal(approved.verbale_cda_id,minutes);
  assert.equal(await val('select stato from public.cda_verbali where id=$1',[minutes]),'approvato');
  assert.equal(await val('select count(*)::int from public.cda_voti where verbale_id=$1',[minutes]),1);
  const download=await ok(service.storage.from('sesto-cda').download(pdfPath));assert.equal(createHash('sha256').update(Buffer.from(await download.arrayBuffer())).digest('hex'),createHash('sha256').update(bytes).digest('hex'));
  console.log('PASS new guard compatibility: confirmed guided transition, idempotent retry, ordinary legacy edit and pending insert, actual CdA prepare/vote/finalize with PDF');
 });
 await check('007.C01-manual-guided-and-emergency-save',async()=>{
  const p=await person('combined saves'),path='/gestionale/soci/'+p;
  const {browser,page}=await session(chromium,{width:1440,height:1000},origin,'segreteria');
  try{
   await page.goto(origin+path+'?tab=adesioni');
   await page.getByRole('button',{name:'Registrazione manuale per altra stagione',exact:true}).click();
   const panel=page.locator('dialog[data-sc-panel][open]');
   await panel.locator('select[name=stagione_id]').selectOption(f.otherSeason);
   await panel.getByRole('button',{name:'Registra adesione',exact:true}).click();
   await page.waitForURL(u=>u.pathname===path&&u.searchParams.get('tab')==='adesioni'&&u.searchParams.get('msg')==='adesione_creata');
   const old=await val("select to_jsonb(a) from public.adesioni a where persona_id=$1 and stagione_id=$2",[p,f.otherSeason]);assert.equal(old.stato,'da_perfezionare');
   await page.getByRole('row').filter({hasText:await val('select nome from public.stagioni where id=$1',[f.otherSeason])}).getByText('Da perfezionare',{exact:false}).first().waitFor({state:'visible'});
   // Previous timeout occurred after a successful manual save. Record and assert the
   // drawer lifecycle before attempting the next action; no speculative app patch.
   console.log(JSON.stringify({type:'SEMPL_A_MANUAL_SAVE',state:old.stato,openPanels:await page.locator('dialog[data-sc-panel][open]').count(),msg:new URL(page.url()).searchParams.get('msg')}));
   await expect(panel,'Successful manual save must dismiss its modal before the next action').toHaveCount(0,{timeout:5000});
   const guided=page.locator('details').filter({has:page.locator('input[name=tipo_adesione][value=nuova_ammissione]')}).last();
   await guided.locator('summary').click();await guided.locator('input[name=conferma_adesione]').check();
   await guided.getByRole('button',{name:'Registra adesione da perfezionare',exact:true}).click();
   await expect(page.getByText('Attiva adesione',{exact:true}).first()).toBeVisible();
   const current=await val('select to_jsonb(a) from public.adesioni a where persona_id=$1 and stagione_id=$2',[p,f.season]);assert.equal(current.stato,'da_perfezionare');
   await expect(page.getByRole('heading',{name:'Adesione della stagione corrente'})).toBeVisible();
   const activate=page.locator('details').filter({has:page.locator('input[name=tipo_adesione][value=attiva]')}).last();
   // Observe actual form state after the preceding persisted transition, before
   // attempting a new confirmation. No forced click, reload or synthetic submit.
   const form=activate.locator('form'),confirmation=activate.locator('input[name=conferma_adesione]'),submit=activate.getByRole('button',{name:'Conferma attivazione',exact:true});
   const activationState=async phase=>{
    const state=await activate.evaluate(el=>{
     const form=el.querySelector('form'),check=form?.querySelector('input[name=conferma_adesione]'),button=form?.querySelector('button[type=submit]'),kind=form?.querySelector('input[name=tipo_adesione]'),revision=form?.querySelector('input[name=revisione_sempl]');
     const rect=button?.getBoundingClientRect(),hit=rect&&rect.width&&rect.height?document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2):null;
     return {open:el.open,busy:form?.getAttribute('aria-busy'),confirmation:check?.checked,confirmationDisabled:check?.matches(':disabled'),submitDisabled:button?.matches(':disabled'),kind:kind?.value,revision:revision?.value,buttonVisible:Boolean(rect?.width&&rect?.height),hitTag:hit?.tagName??null,hitWithinButton:Boolean(hit&&button?.contains(hit)),formError:Boolean(form?.querySelector('[role=alert]')),openDialogs:document.querySelectorAll('dialog[open]').length,discardDialog:Boolean(document.querySelector('.sc-discard-dialog[open]'))};
    }).catch(()=>({detached:true}));
    console.log(JSON.stringify({type:'SEMPL_A_ACTIVATION_STATE',phase,...state}));
    return state;
   };
   await activationState('after-registration');
   await expect(form).toHaveAttribute('aria-busy','false',{timeout:10000});
   await expect(activate.locator('input[name=adesione_id]')).toHaveValue(current.id);
   await expect(activate.locator('input[name=revisione_sempl]')).toHaveValue(String(current.revisione_sempl));
   // Confirmation belongs to the new operation, not the preceding registration.
   await activationState('settled-before-confirmation');
   assert.equal(await confirmation.isChecked(),false,'New activation inherited registration confirmation');
   if(!(await activate.evaluate(el=>el.open)))await activate.locator('summary').click();
   await expect(confirmation).toBeVisible();
   await confirmation.check();
   await activationState('after-explicit-confirmation');
   try{
    await expect(submit).toBeEnabled({timeout:5000});
    await submit.click({timeout:10000});
   }catch(err){
    await activationState('click-failure');
    const actual=await readRow(current.id);
    console.log(JSON.stringify({type:'SEMPL_A_ACTIVATION_PERSISTED',state:actual.stato,revision:actual.revisione_sempl}));
    throw err;
   }
   await page.waitForURL(u=>u.pathname===path&&u.searchParams.get('msg')==='adesione_attivata');
   await expect(page.getByText('Adesione già attiva.',{exact:true})).toBeVisible();
   assert.equal((await readRow(current.id)).stato,'attiva');assert.deepEqual(await readRow(old.id),old);
   await page.goto(origin+path+'?tab=anagrafica');
   const emergency=page.locator('details').filter({has:page.locator('input[name=emergenza_nome]')}).last();
   for(const [name,phone] of [['QA emergenza uno','059000111'],['QA emergenza due','059000222']]){
    if(!(await emergency.evaluate(el=>el.open)))await emergency.locator('summary').click();
    await emergency.locator('input[name=emergenza_nome]').fill(name);await emergency.locator('input[name=emergenza_telefono]').fill(phone);
    await emergency.getByRole('button',{name:'Salva contatto di emergenza',exact:true}).click();
    await expect(page.getByText(name+' · '+phone,{exact:true})).toBeVisible();
    assert.equal(new URL(page.url()).pathname,path);
    assert.deepEqual(await val("select jsonb_build_object('nome',nominativo,'telefono',telefono) from public.contatti_emergenza where persona_id=$1",[p]),{nome:name,telefono:phone});
   }
  }finally{await browser.close();}
 });
 if(!['guard-residual','compat-residual','save-residual'].includes(mode))for(const [engine,viewport,label] of [[chromium,{width:1440,height:1000},'Chromium'],[webkit,{width:390,height:844},'WebKit-phone'],[webkit,{width:834,height:1112},'WebKit-tablet']]){
  await check('007.C05-history-'+label,async()=>{
   const p=await person('history '+label),id=await adhesion(p,f.season),path='/gestionale/soci/'+p;
   const {browser,page}=await session(engine,viewport,origin,'segreteria');
   try{
    await page.goto(origin+path+'?tab=adesioni');
    await page.getByRole('link',{name:'Modifica',exact:true}).click();
    await page.waitForURL(u=>u.pathname==='/gestionale/moduli/adesioni'&&u.searchParams.get('edit')===id);
    const editor=page.locator('dialog[data-sc-panel][open] form').filter({has:page.locator('input[name=adesione_attesa]')}).first();
    const note=editor.locator('textarea[name=note]');await note.fill('QA bozza history');
    // Actual browser history traversal, no private client API. Dismiss native warning.
    let dialogs=0;page.on('dialog',async d=>{dialogs++;await d.dismiss();});
    await page.evaluate(()=>{history.back();});
    // Observe both outcomes rather than interpreting a timeout as a code defect.
    await page.waitForFunction(()=>location.pathname.startsWith('/gestionale/soci/')||!!document.querySelector('.sc-discard-dialog[open]'),null,{timeout:2500}).catch(()=>{});
    const left=new URL(page.url()).pathname===path;
    const custom=await page.getByRole('dialog',{name:'Modifiche non salvate'}).isVisible();
    if(custom)await page.getByRole('button',{name:'Continua a modificare'}).click();
    const retained=await note.isVisible()&&await note.inputValue()==='QA bozza history';
    console.log(JSON.stringify({type:'SEMPL_A_HISTORY',label,left,nativeDialogs:dialogs,custom,retained,storedNote:(await readRow(id)).note??null}));
    if(left&&!retained&&dialogs===0&&!custom)throw Error('Observed history traversal abandoned dirty draft without warning');
    assert.ok(!left&&retained&&(dialogs>0||custom),'History test inconclusive: no confirmed protected traversal');
    assert.equal((await readRow(id)).note,null);
   }finally{await browser.close();}
  });
 }
 await check('compat-linked-data',async()=>assert.deepEqual(await linkedSnapshot(),f.before));
 console.log(JSON.stringify({type:'SEMPL_A_RESIDUAL_SUMMARY',findings}));
 assert.ok(findings.every(x=>x.status==='PASS'),'Residual defects or inconclusive checks recorded; no automatic fix or GO');
}finally{await db.end();}
