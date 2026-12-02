import assert from 'node:assert/strict';
import {randomUUID,createHash,createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {inflateRawSync} from 'node:zlib';
import {createClient} from '@supabase/supabase-js';
import {execFileSync} from 'node:child_process';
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
function xml(b){
 const raw=Buffer.from(b);let p=0;
 while(raw.readUInt32LE(p)===0x04034b50){const method=raw.readUInt16LE(p+8),size=raw.readUInt32LE(p+18),n=raw.readUInt16LE(p+26),extra=raw.readUInt16LE(p+28),name=raw.subarray(p+30,p+30+n).toString();const start=p+30+n+extra;
  if(name==='word/document.xml')return (method===8?inflateRawSync(raw.subarray(start,start+size)):raw.subarray(start,start+size)).toString();
  p=start+size;
 }
 throw Error('Word XML missing');
}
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

const oldSource=execFileSync('git',['show','570b29c8810a038374072cabe2e5c695c7ab3403:lib/cda-beta-docs.ts'],{encoding:'utf8'});
const oldLib={};new Function('exports','require',ts.transpileModule(oldSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText)(oldLib,require);
const migration=async name=>{assert.equal(dbUrl.port,'54322');assert.ok(['localhost','127.0.0.1'].includes(dbUrl.hostname));await db.query(readFileSync(new URL('../docs/cda-v14/release/'+name+'.sql',import.meta.url),'utf8'));};
const tables=['public.persone','public.richieste','public.adesioni','public.cda_verbali','public.cda_adesioni','public.cda_deliberazioni','public.cda_esiti_domande','public.qualifiche_associative','public.provenienza_adesioni','public.eventi_qualifica_associativa','cda14_private.documenti_versioni','cda14_private.documenti_impronte','cda14_private.file_beta','cda14_private.conferme_beta','cda14_private.copie_beta','cda14_private.pubblicazioni_beta'];
const snapshot=async()=>Object.fromEntries(await Promise.all(tables.map(async t=>[t,await val("select encode(sha256(convert_to(coalesce(jsonb_agg(x order by x::text),'[]'::jsonb)::text,'UTF8')),'hex') from (select to_jsonb(z)"+(t==='public.cda_esiti_domande'?"-'anagrafica_snapshot'":"")+" x from "+t+" z) q")]))); 
const art=join(e.RUNNER_TEMP,'err003-residual-documents');await mkdir(art,{recursive:true});
try{
 const today=await val("select (now() at time zone 'Europe/Rome')::date::text");
 const staff=await account('segreteria','Staff'),outsider=await account(null,'Outsider',false);
 await db.query('update public.stagioni set attiva=false where attiva');
 const season=await val("insert into public.stagioni(nome,dal,al,attiva) values($1,current_date-30,current_date+90,true) returning id",['QA ERR003 residual '+randomUUID()]);
 const councillors=[];
 for(let i=0;i<3;i++){const c=await account('consigliere_cda','Councillor '+i);councillors.push(c);
  c.mandate=(await ok(rpc(staff.api,'crea_mandato',{persona_id:c.person,dal:today,al:await val("select (current_date+interval '1 year')::date::text"),atto_ref:'Mandato QA'}))).id;}
 for(const [i,role] of [[0,'presidente'],[1,'segretario']])await ok(rpc(staff.api,'crea_carica',{persona_id:councillors[i].person,carica:role,mandato_id:councillors[i].mandate,dal:today,al:await val("select (current_date+interval '1 year')::date::text"),atto_ref:'Carica QA'}));
 await db.query("insert into cda14_private.renderer_key_beta(id,secret) values(true,decode($1,'hex'))",[e.CDA_V14_RENDER_KEY]);
 const votes=Object.fromEntries(councillors.map(x=>[x.person,'favorevole']));
 const createSession=async()=> (await ok(rpc(staff.api,'crea_seduta',{data_seduta:today,modalita:'presenza',luogo:'Sede QA',periodo_dal:'',periodo_al:'',eletti:3,verifica_ref:'Assetto QA documentato'}))).id;
 const record=async(sid,esiti,modern=false)=>{
  await ok(rpc(staff.api,'salva_presenze',{id:sid,presenze:councillors.map((x,i)=>({persona_id:x.person,presenza:'presente',presiede:i===0,verbalizza:i===1}))}));
  await ok(rpc(staff.api,'apri_seduta',{id:sid,ora:'18:00'}));
  await ok(rpc(staff.api,'delibera',{seduta_id:sid,operazione_id:randomUUID(),esiti,...(modern?{modo:'seduta_gia_avvenuta',atto_ref:'Riferimento verbale QA effettivo',conferma:true}:{})}));
  await ok(rpc(staff.api,'chiudi_seduta',{id:sid,ora:'19:00'}));
 };
 const reserve=async(sid,previous='',note='')=>ok(docs(staff.api,'prenota',{id:randomUUID(),seduta_id:sid,precedente_id:previous,nota:note}));
 const register=async(v,pair)=>ok(docs(staff.api,'registra',{id:v.id,pdf:pair.pdf.toString('base64'),docx:pair.docx.toString('base64'),proof:hmac(['cda-beta-pair-v1',v.id,v.fonte_sha256,v.modello_sha256,sha(pair.docx),sha(pair.pdf)])}));
 const readOriginal=async(v,fmt)=>Buffer.from((await ok(docs(staff.api,'leggi_originale',{id:v.id,formato:fmt}))).bytes,'base64');
 const meta=v=>({kind:'versione',version:v.versione,sourceHash:v.fonte_sha256,rendererHash:v.modello_sha256});
 // Populated history from the actual old CdA gateway, before ERR003 SQL.
 const hist=await applicant(staff,'HIST');
 await ok(rpc(staff.api,'classifica',{adesione_id:hist.adhesion,categoria:'nuova_online',richiesta_id:hist.request,evidenza_ref:'Storico QA'}));
 const hs=await createSession();await record(hs,[{adesione_id:hist.adhesion,esito:'ammessa',motivazione:'',voti:votes}]);
 const v1=await reserve(hs);assert.equal(v1.modello_sha256,oldLib.MODEL_HASH);
 const pair1=await oldLib.renderCdaPair(v1.fonte,meta(v1));await register(v1,pair1);
 await ok(docs(councillors[0].api,'conferma',{id:v1.id,sha256:sha(pair1.pdf),accetto:true}));
 const copyProof=hmac(['cda-beta-copy-v1',v1.id,v1.fonte_sha256,sha(pair1.pdf),sha(pair1.pdf),'false',sha('')]);
 await ok(docs(staff.api,'salva_copia',{id:v1.id,pdf:pair1.pdf.toString('base64'),oscurata:false,motivo:null,proof:copyProof}));
 await ok(docs(staff.api,'pubblica',{id:v1.id,sha256:sha(pair1.pdf),accetto:true}));
 // Legacy approved minute and active adhesion are synthetic, populated before candidate migration.
 const legacyPerson=await val("insert into public.persone(nome,cognome,data_nascita,luogo_nascita) values('QA','Legacy','1985-01-01','Modena') returning id");
 const legacyId=randomUUID();
 const legacyPdf=legacyId+'/definitivo.pdf',legacyDocx=legacyId+'/originale.docx';
 await ok(service.storage.from('sesto-cda').upload(legacyPdf,pair1.pdf,{contentType:'application/pdf'}));
 await ok(service.storage.from('sesto-cda').upload(legacyDocx,pair1.docx,{contentType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}));
 await db.query("insert into public.cda_verbali(id,data_consiglio,oggetto,tipo,stato,percorso_docx,percorso_pdf,creato_da,approvato_il) values($1,current_date,'Verbale storico QA','Approvazione Adesioni Soci','approvato',$2,$3,$4,now())",[legacyId,legacyDocx,legacyPdf,staff.user.id]);
 const legacyAd=await val("insert into public.adesioni(persona_id,stagione_id,stato,verbale_cda_id,data_approvazione) values($1,$2,'attiva',$3,now()) returning id",[legacyPerson,season,legacyId]);
 await db.query('insert into public.cda_adesioni(verbale_id,adesione_id) values($1,$2)',[legacyId,legacyAd]);
 const before=await snapshot(),historicalSource=await ok(rpc(staff.api,'fonte',{id:hs}));
 await migration('05_ERR003_QUEUE_CANDIDATE');await migration('06_ERR003_DOCUMENTS_CANDIDATE');assert.deepEqual(await snapshot(),before,'populated historical rows changed during additive migrations');
 assert.deepEqual(await ok(rpc(staff.api,'fonte',{id:hs})),historicalSource);
 assert.deepEqual(await readOriginal(v1,'pdf'),pair1.pdf);assert.deepEqual(await readOriginal(v1,'docx'),pair1.docx);
 console.log('PASS C07 populated legacy and CdA v1 historical records preserved through 05/06');
 // Seed a completed source-2 record and a version-2 reservation before refinement.
 const a=await applicant(staff,'C03-A'),b=await applicant(staff,'C03-B');
 // Synthetically populated tax code; checksum generated solely for QA fixture.
 const prefix='TSTQAA90A01F257',odd=[1,0,5,7,9,13,15,17,19,21,2,4,18,20,11,3,6,8,12,14,16,10,22,25,24,23],digits=[1,0,5,7,9,13,15,17,19,21];
 const cf=prefix+String.fromCharCode(65+[...prefix].reduce((n,c,i)=>n+(i%2===0?(/\d/.test(c)?digits[Number(c)]:odd[c.charCodeAt(0)-65]):(/\d/.test(c)?Number(c):c.charCodeAt(0)-65)),0)%26);
 await db.query('update public.persone set codice_fiscale=$1 where id=$2',[cf,a.person]);
 const sid=await createSession(),q=await ok(rpc(staff.api,'coda_ammissioni',{page:1,seduta_id:sid}));
 const selection=q.items.filter(x=>[a.adhesion,b.adhesion].includes(x.id)).map(x=>({id:x.id,richiesta_id:x.richiesta_id,impronta:x.impronta}));
 assert.equal(selection.length,2);
 await ok(rpc(staff.api,'riserva_ammissioni',{seduta_id:sid,elenco:selection,conferma:true}));
 const agenda=await ok(rpc(staff.api,'fonte_agenda',{id:sid}));
 const agendaModel=lib.buildAgendaModel(agenda);await writeFile(join(art,'agenda.docx'),lib.renderCdaDocx(agendaModel));await writeFile(join(art,'agenda.pdf'),await lib.renderCdaPdf(agendaModel));
 await record(sid,[{adesione_id:a.adhesion,esito:'ammessa',motivazione:'',voti:votes},{adesione_id:b.adhesion,esito:'respinta',motivazione:'Motivo sintetico riservato',voti:votes}],true);
 const v2=await reserve(sid);assert.equal(v2.modello_sha256,oldLib.OFFICIAL_MODEL_HASH);
 const pair2=await oldLib.renderCdaPair(v2.fonte,meta(v2));
 const pre7=await snapshot();await migration('07_ERR003_DOCUMENT_REFINEMENT_CANDIDATE');assert.deepEqual(await snapshot(),pre7,'refinement changed populated rows');
 // Existing pending renderer-2 reservation remains valid; bytes exactly preserved.
 const resumed=await ok(docs(staff.api,'prenota',{id:v2.id,seduta_id:sid,precedente_id:'',nota:''}));assert.deepEqual(resumed,v2);
 const same2=await lib.renderCdaPair(v2.fonte,meta(v2));assert.deepEqual(same2,pair2,'renderer2 byte compatibility');
 const same1=await lib.renderCdaPair(v1.fonte,meta(v1));assert.deepEqual(same1,pair1,'renderer1 byte compatibility');
 await register(v2,same2);
 await ok(docs(councillors[0].api,'conferma',{id:v2.id,sha256:sha(same2.pdf),accetto:true}));
 const v3=await reserve(sid,v2.id,'Correzioni formali del modello');assert.equal(v3.modello_sha256,lib.REFINED_MODEL_HASH);assert.equal(v3.fonte_sha256,v2.fonte_sha256);
 const pair3=await lib.renderCdaPair(v3.fonte,meta(v3));
 const text=xml(pair3.docx);for(const token of ['ASSOCIAZIONE SPORTIVA DILETTANTISTICA SUBACQUEA SESTO CONTINENTE','VERBALE DEL CONSIGLIO DIRETTIVO N.','Via Giacomo Balla','Data richiesta ammissione',cf,'Via sintetica originale','1 ammessa, 1 respinta, 0 rinviate','condotta morale, civile e sportiva','regolamenti FIPSAS non è attestata','Varie ed eventuali: nessun punto ulteriore documentato','Lettura e approvazione del verbale: non attestate','Il Segretario','Il Presidente'])assert.ok(text.includes(token),token);
 assert.ok(!text.includes('all’unanimità'));assert.equal((text.match(/ASSOCIAZIONE SPORTIVA DILETTANTISTICA SUBACQUEA SESTO CONTINENTE/g)||[]).length,1);
 assert.ok(!text.includes('A.S.D. SUBACQUEA SESTO CONTINENTE'));
 assert.ok((await PDFDocument.load(pair3.pdf)).getPageCount()>0);
 await writeFile(join(art,'verbale.docx'),pair3.docx);await writeFile(join(art,'verbale.pdf'),pair3.pdf);
 const reason='Dati riservati';const copy=await lib.renderCdaPdf(lib.buildCdaModel(v3.fonte,{kind:'copia',version:v3.versione,sourceHash:v3.fonte_sha256,originalHash:sha(pair3.pdf),redacted:true,reason,rendererHash:v3.modello_sha256}));
 await writeFile(join(art,'copia-omissis.pdf'),copy);
 assert.throws(()=>lib.modelHash(v3.fonte,'0'.repeat(64)));
 await register(v3,pair3);
 assert.deepEqual(await readOriginal(v2,'docx'),pair2.docx);assert.deepEqual(await readOriginal(v2,'pdf'),pair2.pdf);
 assert.deepEqual(await readOriginal(v1,'docx'),pair1.docx);
 console.log('PASS C03 refined output, populated CF, no invented attestations, exact v1/v2 bytes and version3 source continuity');
 // Non-destructive operational rollback: freeze new writes, preserve reads and every persisted fact.
 const complete=await snapshot();
 await db.query('select cda14_private.imposta_arresto_lab(true)');
 assert.equal(await val('select nuove_scritture from cda14_private.stato_operativo_lab where id'),false);
 await denied(docs(staff.api,'prenota',{id:randomUUID(),seduta_id:sid,precedente_id:v3.id,nota:'must be frozen'}),'new version during rollback');
 await denied(rpc(staff.api,'crea_seduta',{data_seduta:today,modalita:'presenza',luogo:'Sede QA',eletti:3,verifica_ref:'must be frozen'}),'new session during rollback');
 for(const [v,pair] of [[v1,pair1],[v2,pair2],[v3,pair3]]){assert.deepEqual(await readOriginal(v,'pdf'),pair.pdf);assert.deepEqual(await readOriginal(v,'docx'),pair.docx);}
 assert.deepEqual(await readOriginal(v1,'pdf'),Buffer.from((await ok(docs(staff.api,'leggi_copia',{id:v1.id}))).bytes,'base64'));
 assert.deepEqual(await snapshot(),complete,'conservative rollback altered persisted history');
 const legacyRead=await ok(service.storage.from('sesto-cda').download(legacyPdf));assert.equal(sha(Buffer.from(await legacyRead.arrayBuffer())),sha(pair1.pdf));
 await denied(docs(outsider.api,'leggi_originale',{id:v3.id,formato:'pdf'}),'rollback unauthorized read');
 // Restore only the disposable local switch, do not roll back migrations or records.
 await db.query('select cda14_private.imposta_arresto_lab(false)');assert.equal(await val('select nuove_scritture from cda14_private.stato_operativo_lab where id'),true);
 assert.deepEqual(await snapshot(),complete,'reopening writes altered history');
 console.log('PASS C07 conservative rollback and reopen: no destructive down migration, old/new originals readable, published history and legacy storage preserved, writes blocked');
}finally{await db.end();}
