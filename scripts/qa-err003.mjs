import assert from 'node:assert/strict';
import {randomUUID,createHash,createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {inflateRawSync} from 'node:zlib';
import {createClient} from '@supabase/supabase-js';
import {chromium,webkit,expect} from '@playwright/test';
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
async function loginBrowser(page,acct){
 await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(acct.email);await page.locator('input[name=password]').fill(acct.password);await page.getByRole('button',{name:'Accedi',exact:true}).click();
 await page.waitForURL(u=>u.origin===origin&&!['/','/accedi','/smista'].includes(u.pathname),{timeout:30000});
}
try{
 const today=await val("select (now() at time zone 'Europe/Rome')::date::text");
 const staff=await account('segreteria','Staff'),staff2=await account('amministratore','Staff2'),outsider=await account(null,'Outsider',false);
 await db.query('update public.stagioni set attiva=false where attiva');
 const season=await val("insert into public.stagioni(nome,dal,al,attiva) values($1,current_date-30,current_date+90,true) returning id",['QA ERR003 '+randomUUID()]);
 const a=await applicant(staff,'A'),b=await applicant(staff,'B'),c=await applicant(staff,'TEST',true);
 const queue=async(api,sid)=>await ok(rpc(api,'coda_ammissioni',{page:1,...(sid?{seduta_id:sid}:{})}));
 const q=await queue(staff.api);assert.deepEqual(new Set(q.items.map(x=>x.id)),new Set([a.adhesion,b.adhesion]));
 await denied(rpc(anonymous,'coda_ammissioni',{page:1}),'anonymous queue');await denied(rpc(outsider.api,'coda_ammissioni',{page:1}),'outsider queue');
 await denied(staff.api.rpc('transizione_adesione_sempl',{p_tipo:'attiva',p_persona:a.person,p_stagione:season,p_id:a.adhesion,p_revisione:await val('select revisione_sempl from public.adesioni where id=$1',[a.adhesion]),p_conferma:true,p_richiesta:randomUUID()}),'premature guided activation');
 const createSession=async()=> (await ok(rpc(staff.api,'crea_seduta',{data_seduta:today,modalita:'presenza',luogo:'Sede QA',periodo_dal:'',periodo_al:'',eletti:3,verifica_ref:'Assetto QA documentato'}))).id;
 const s1=await createSession(),s2=await createSession();
 const entries=q.items.map(x=>({id:x.id,richiesta_id:x.richiesta_id,impronta:x.impronta}));
 await denied(rpc(staff.api,'riserva_ammissioni',{seduta_id:s1,elenco:entries,conferma:false}),'no confirmation');
 const invalid=[...entries].sort((a,b)=>a.id.localeCompare(b.id));invalid[1]={...invalid[1],impronta:'0'.repeat(64)};
 await denied(rpc(staff.api,'riserva_ammissioni',{seduta_id:s1,elenco:invalid,conferma:true}),'invalid second item');
 assert.equal(Number(await val('select count(*) from cda14_private.agenda_ammissioni')),0);
 assert.equal(Number(await val('select count(*) from public.provenienza_adesioni where adesione_id=any($1::uuid[])',[[a.adhesion,b.adhesion]])),0);
 const competing=await Promise.all([rpc(staff.api,'riserva_ammissioni',{seduta_id:s1,elenco:[entries[0]],conferma:true}),rpc(staff2.api,'riserva_ammissioni',{seduta_id:s2,elenco:[entries[0]],conferma:true})]);
 assert.equal(competing.filter(x=>!x.error).length,1,'one exclusive reservation');
 const winner=competing[0].error?s2:s1;
 assert.ok(!(await queue(staff.api,winner===s1?s2:s1)).items.some(x=>x.id===entries[0].id));
 await ok(rpc(staff.api,'rilascia_ammissione',{seduta_id:winner,adesione_id:entries[0].id,conferma:true}));
 assert.equal(Number(await val("select count(*) from public.qualifiche_associative")),0);
 assert.equal(await val("select stato::text from public.adesioni where id=$1",[a.adhesion]),'da_perfezionare');
 console.log('PASS ERR003 queue, authorization, failed batch rollback, concurrency, no premature activation');
 const councillors=[];
 for(let i=0;i<3;i++){const person=await account('consigliere_cda','Councillor '+i);councillors.push(person);
  person.mandate=(await ok(rpc(staff.api,'crea_mandato',{persona_id:person.person,dal:today,al:await val("select (current_date+interval '1 year')::date::text"),atto_ref:'Mandato QA'}))).id;}
 for(const [i,role] of [[0,'presidente'],[1,'segretario']])await ok(rpc(staff.api,'crea_carica',{persona_id:councillors[i].person,carica:role,mandato_id:councillors[i].mandate,dal:today,al:await val("select (current_date+interval '1 year')::date::text"),atto_ref:'Carica QA'}));
 // A real staff browser selects both applications. No live credentials are used.
 const art=join(e.RUNNER_TEMP,'err003-documents');await mkdir(art,{recursive:true});
 for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
  const browser=await engine.launch(),context=await browser.newContext({viewport:{width:1280,height:900}}),page=await context.newPage();
  try{
   await loginBrowser(page,staff);await page.goto(origin+root+'?tab=sedute&id='+s1);
   await expect(page.getByRole('heading',{name:'Domande approvate da sottoporre al Consiglio'})).toBeVisible();
   if(name==='chromium'){
    const form=page.locator('form').filter({has:page.locator('input[name=op][value=riserva_ammissioni]')});
    for(const entry of entries)await form.locator('input[name=adesione][value="'+entry.id+'"]').check();
    await form.locator('input[name=conferma]').check();await form.getByRole('button',{name:'Inserisci selezionate in seduta'}).click();await expect(page).toHaveURL(/msg=ok/);
   }
   for(const size of [{width:320,height:568},{width:390,height:844},{width:768,height:1024},{width:1280,height:900}]){
    await page.setViewportSize(size);await expect(page.getByRole('link',{name:'Anteprima preparatoria Word'})).toBeVisible();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'ERR003 overflow '+name+' '+size.width);
   }
   for(const format of ['pdf','docx']){
    const response=await context.request.get(origin+root+'/documento?id='+s1+'&formato='+format+'&tipo=agenda');assert.equal(response.status(),200);
    const bytes=await response.body();if(format==='pdf'){assert.ok((await PDFDocument.load(bytes)).getPageCount()>0)}else{const content=xml(bytes);assert.match(content,/BOZZA PREPARATORIA/);assert.match(content,/Via sintetica originale/);assert.match(content,/Da deliberare/);}
    if(name==='chromium')await writeFile(join(art,'agenda.'+format),bytes);
   }
   console.log('PASS ERR003 '+name+' staff selection/agenda routes and responsive');
  }finally{await context.close();await browser.close();}
 }
 assert.equal(Number(await val('select count(*) from public.qualifiche_associative')),0);
 assert.equal(Number(await val("select count(*) from cda14_private.agenda_ammissioni where seduta_id=$1 and rilasciata_il is null",[s1])),2);
 const agenda=await ok(rpc(staff.api,'fonte_agenda',{id:s1}));assert.equal(agenda.domande.length,2);
 await denied(rpc(outsider.api,'fonte_agenda',{id:s1}),'outsider agenda');
 await ok(rpc(staff.api,'salva_presenze',{id:s1,presenze:councillors.map((x,i)=>({persona_id:x.person,presenza:'presente',presiede:i===0,verbalizza:i===1}))}));
 await ok(rpc(staff.api,'apri_seduta',{id:s1,ora:'18:00'}));
 const votes=Object.fromEntries(councillors.map(x=>[x.person,'favorevole']));
 const esiti=[{adesione_id:a.adhesion,esito:'ammessa',motivazione:'',voti:votes},{adesione_id:b.adhesion,esito:'respinta',motivazione:'Motivazione sintetica riservata QA',voti:votes}];
 const payload={seduta_id:s1,operazione_id:randomUUID(),esiti,modo:'seduta_gia_avvenuta',atto_ref:'Riferimento verbale QA effettivo',conferma:true};
 await denied(rpc(staff.api,'delibera',{...payload,conferma:false}),'unconfirmed decision');
 const failed=structuredClone(payload);failed.esiti[1].voti=Object.fromEntries(councillors.map(x=>[x.person,'contrario']));
 await denied(rpc(staff.api,'delibera',failed),'invalid second vote');
 assert.equal(Number(await val('select count(*) from public.cda_deliberazioni')),0);assert.equal(Number(await val('select count(*) from public.qualifiche_associative')),0);
 const related=async()=>await val("select jsonb_build_array((select count(*) from public.tesseramenti),(select count(*) from public.quote_associative),(select count(*) from public.certificati_medici))");
 const before=await related();const first=await ok(rpc(staff.api,'delibera',payload));assert.equal(first.id,payload.operazione_id);
 const retry=await ok(rpc(staff.api,'delibera',payload));assert.equal(retry.ripetizione,true);
 await denied(rpc(staff.api,'delibera',{...payload,atto_ref:'changed'}),'changed replay');
 assert.equal(await val('select stato::text from public.adesioni where id=$1',[a.adhesion]),'attiva');
 assert.equal(await val('select stato::text from public.adesioni where id=$1',[b.adhesion]),'da_perfezionare');
 assert.equal(Number(await val('select count(*) from public.qualifiche_associative where persona_id=$1',[a.person])),1);
 assert.equal(Number(await val('select count(*) from public.qualifiche_associative where persona_id=$1',[b.person])),0);
 assert.deepEqual(await related(),before);
 assert.equal(Number(await val('select count(*) from public.cda_esiti_domande')),2);
 assert.equal((await queue(staff.api)).items.length,0);
 await ok(rpc(staff.api,'chiudi_seduta',{id:s1,ora:'19:00'}));
 const actual=await ok(rpc(staff.api,'fonte',{id:s1}));assert.equal(actual.schema,'cda-v14-doc-source-2');
 await db.query("update public.persone set indirizzo='Via cambiata dopo la delibera' where id=$1",[a.person]);
 assert.deepEqual(await ok(rpc(staff.api,'fonte',{id:s1})),actual);
 console.log('PASS ERR003 effective recorded outcome, atomic qualification/adhesion, failed vote rollback, replay, immutable snapshot');
 await db.query("insert into cda14_private.renderer_key_beta(id,secret) values(true,decode($1,'hex'))",[e.CDA_V14_RENDER_KEY]);
 const version=await ok(docs(staff.api,'prenota',{id:randomUUID(),seduta_id:s1,precedente_id:'',nota:''}));
 assert.equal(version.modello_sha256,lib.OFFICIAL_MODEL_HASH);
 const pair=await lib.renderCdaPair(version.fonte,{kind:'versione',version:version.versione,sourceHash:version.fonte_sha256});
 assert.ok((await PDFDocument.load(pair.pdf)).getPageCount()>0);
 const text=xml(pair.docx);for(const token of ['Via sintetica originale','Il Segretario','Il Presidente','Motivazione sintetica riservata QA','Via Giacomo Balla','Data richiesta','Riferimento verbale QA effettivo'])assert.ok(text.includes(token),token);
 assert.ok(!text.includes('Via cambiata dopo la delibera'));assert.ok(!text.includes('all’unanimità'));
 await writeFile(join(art,'verbale.pdf'),pair.pdf);await writeFile(join(art,'verbale.docx'),pair.docx);
 await ok(docs(staff.api,'registra',{id:version.id,pdf:pair.pdf.toString('base64'),docx:pair.docx.toString('base64'),proof:hmac(['cda-beta-pair-v1',version.id,version.fonte_sha256,version.modello_sha256,sha(pair.docx),sha(pair.pdf)])}));
 const original=await ok(docs(staff.api,'leggi_originale',{id:version.id,formato:'pdf'}));assert.equal(original.sha256,sha(pair.pdf));
 await denied(docs(outsider.api,'leggi_originale',{id:version.id,formato:'pdf'}),'outsider original');
 await ok(docs(councillors[0].api,'conferma',{id:version.id,sha256:sha(pair.pdf),accetto:true}));
 const reason='Dati anagrafici e motivazioni riservate';
 const integralProof=hmac(['cda-beta-copy-v1',version.id,version.fonte_sha256,sha(pair.pdf),sha(pair.pdf),'false',sha('')]);
 await denied(docs(staff.api,'salva_copia',{id:version.id,pdf:pair.pdf.toString('base64'),oscurata:false,motivo:null,proof:integralProof}),'private data in integral copy');
 const copyModel=lib.buildCdaModel(version.fonte,{kind:'copia',version:version.versione,sourceHash:version.fonte_sha256,originalHash:sha(pair.pdf),redacted:true,reason});
 assert.ok(!JSON.stringify(copyModel).includes('Via sintetica originale'));assert.ok(!JSON.stringify(copyModel).includes(b.surname));assert.ok(!JSON.stringify(copyModel).includes('Motivazione sintetica riservata QA'));
 const copy=await lib.renderCdaPdf(copyModel);
 await ok(docs(staff.api,'salva_copia',{id:version.id,pdf:copy.toString('base64'),oscurata:true,motivo:reason,proof:hmac(['cda-beta-copy-v1',version.id,version.fonte_sha256,sha(pair.pdf),sha(copy),'true',sha(reason)])}));
 await ok(docs(staff.api,'pubblica',{id:version.id,sha256:sha(copy),accetto:true}));
 await denied(docs(outsider.api,'leggi_copia',{id:version.id}),'outsider published copy');
 await writeFile(join(art,'copia-omissis.pdf'),copy);
 console.log('PASS ERR003 Word/PDF hashes, actual model content, authorized single confirmation, mandatory redaction and restricted publication');
}finally{await db.end();}
