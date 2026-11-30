import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createClient} from '@supabase/supabase-js';
import {PDFDocument} from 'pdf-lib';
import {chromium,expect} from '@playwright/test';
const e=process.env;
assert.equal(e.QA_ISOLATED_ENV,'true');assert.equal(e.SESTO_TEST_MODE,'true');assert.equal(e.SESTO_EMAIL_MODE,'simulate');
assert.equal(e.SC_STRUCTURAL_RPC+'/'+e.SC_STRUCTURAL_RPC_RELEASE,'false/false');
const local=(s,port)=>{const u=new URL(s);assert.ok(['localhost','127.0.0.1'].includes(u.hostname)&&u.port===port);return u.origin};
const candidate=local(e.QA_BASE_URL,'3314'),baseline=local(e.QA_BASELINE_URL,'3315'),api=local(e.NEXT_PUBLIC_SUPABASE_URL,'54321');
const db=createClient(api,e.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const a=JSON.parse(await readFile(join(e.QA_WORK_DIR,'accounts.json'),'utf8'));
const out='artifacts/p322-rollback';await mkdir(out,{recursive:true});
const report={candidate:e.QA_HEAD_SHA,baseline:e.QA_BASELINE_SHA,rpcMode:'OFF/OFF',checks:[],limitations:'Origin switch between exact locally built applications, shared migrated DB; no actual Vercel rollback, network fencing or production backup. No down migration. No fault injection in destructive medical compensation.'};
const check=(condition,label)=>{assert.ok(condition,label);report.checks.push(label);console.log('PASS '+label)};
const ok=async q=>{const r=await q;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data};
const hash=b=>createHash('sha256').update(b).digest('hex');
const row=(table,id)=>ok(db.from(table).select('*').eq('id',id).single());
const digest=async(bucket,path)=>hash(Buffer.from(await (await ok(db.storage.from(bucket).download(path))).arrayBuffer()));
const date=n=>{const t=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());const d=new Date(t+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const pdf=async label=>{const d=await PDFDocument.create();d.addPage().drawText(label);return Buffer.from(await d.save())};
const docxSource=await readFile('scripts/p322-operational-api.mjs','utf8');
const word=Buffer.from(docxSource.match(/const word=Buffer.from\('([^']+)','base64'\)/)[1],'base64');
const run=randomUUID().slice(0,8),browser=await chromium.launch();
const contexts=[];
async function login(origin,account){
 const ctx=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(ctx);const p=await ctx.newPage();
 await p.goto(origin+'/accedi');await p.locator('input[name=email]').first().fill(account.email);await p.locator('input[name=password]').fill(account.password);
 await p.getByRole('button',{name:'Accedi',exact:true}).click();
 await p.waitForURL(u=>!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});return p;
}
async function cert(p,origin,person,bytes,expected){
 await p.goto(origin+'/area-personale/certificato?persona='+person);await p.locator('input[name=rilasciato_il]').fill(date(-1));await p.locator('input[name=scade_il]').fill(date(90));
 await p.locator('input[name=file]').setInputFiles({name:'qa.pdf',mimeType:'application/pdf',buffer:bytes});await p.getByRole('button',{name:'Carica certificato',exact:true}).click();
 await p.getByText(expected).first().waitFor({timeout:30000});
}
const success='Documento ricevuto, in attesa di verifica amministrativa.';
async function board(p,origin,subject){
 await p.goto(origin+'/organi-sociali?tab=sedute');
 await p.getByRole('button',{name:'Nuova seduta e verbale',exact:true}).first().click();
 await p.locator('input[name=data_consiglio]').fill(date(0));await p.locator('input[name=oggetto]').fill(subject);await p.locator('select[name=tipo]').selectOption('Misto');
 await p.locator('input[name=documento]').setInputFiles({name:'qa.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:word});
 await p.getByRole('button',{name:'Carica bozza',exact:true}).click();
 await p.waitForURL(u=>u.pathname==='/organi-sociali/archivio'&&u.searchParams.get('msg')==='bozza_ok',{timeout:30000});
 return await ok(db.from('cda_verbali').select('*').eq('oggetto',subject).single());
}
async function card(p,origin,adhesion,issuer,number){
 await p.goto(origin+'/gestionale/moduli/tesseramenti?nuovo=1');
 const form=p.locator('form.module-form');await form.waitFor({state:'visible'});
 await form.locator('select[name=adesione_id]').selectOption(adhesion);
 await form.locator('input[name=ente]').fill(issuer);
 await form.locator('select[name=stato]').selectOption('attiva');
 await form.locator('input[name=scade_il]').fill(date(90));
 if(number){await form.locator('input[name=numero_tessera]').fill(number);await form.locator('input[name=emessa_il]').fill(date(0));}
 await form.getByRole('button',{name:'Salva tesseramento',exact:true}).click();
 if(number){await p.getByText('Modifiche salvate correttamente.',{exact:true}).waitFor({timeout:30000});}
 else{await p.getByRole('alert').filter({hasText:/non consentita|Impossibile|Numero|Controlla/i}).first().waitFor({timeout:30000});}
 return await ok(db.from('tesseramenti').select('*').eq('adesione_id',adhesion).eq('ente',issuer));
}
try{
 const cm=await login(candidate,a.member),cs=await login(candidate,a.staff);
 const adhesion=(await ok(db.from('adesioni').select('id').eq('persona_id',a.member.person).single())).id;
 const initialBytes=await pdf('P322 created before rollback '+run);
 await cert(cm,candidate,a.member.person,initialBytes,success);
 const initialDoc=await ok(db.from('documenti').select('*').eq('persona_id',a.member.person).eq('categoria','Certificato medico').single());
 const initialCert=await ok(db.from('certificati_medici').select('*').eq('documento_id',initialDoc.id).single());
 const originalBoard=await board(cs,candidate,'P322 before rollback '+run);
 const originalReservation=await ok(db.from('cda_caricamenti_p322').select('*').eq('verbale_id',originalBoard.id).single());check(Boolean(originalReservation.concluso_il),'candidate board has completed reservation');
 const cards=await card(cs,candidate,adhesion,'QA candidate '+run,'C-'+run);check(cards.length===1,'candidate valid card saved');
 const snapshot={doc:initialDoc,cert:initialCert,board:originalBoard,reservation:originalReservation,card:cards[0]};
 const boardPaths=[originalBoard.percorso_docx,originalBoard.percorso_docx.replace('.docx','.anteprima.pdf'),originalBoard.percorso_docx.replace('.docx','.deliberato.pdf')];
 const objects=[['sesto-documenti',initialDoc.percorso_storage],...boardPaths.map(p=>['sesto-cda',p])];
 const before=await Promise.all(objects.map(([b,p])=>digest(b,p)));
 check(before[0]===hash(initialBytes)&&before[1]===hash(word),'candidate original file bytes verified');
 // Prepare a genuinely incomplete reservation, as if interrupted after the SQL insert.
 const pendingBytes=await pdf('P322 interrupted '+run),dal=date(-1),al=date(90),u=a.member.id,person=a.member.person;
 const fp=createHash('sha256').update(JSON.stringify(['medical-v1',u,person,dal,al,'pdf'])).update(pendingBytes).digest('hex');
 const pendingPath=u+'/certificati/'+fp+'.pdf';
 const payload={nome:'Certificato medico '+dal,categoria:'Certificato medico',ambito:'personale',visibilita:'proprietario',utente_id:u,persona_id:person,percorso_storage:pendingPath,impronta_invii_p0:createHash('sha256').update(JSON.stringify(['medical-person-v2',person.toLowerCase()])).update(pendingBytes).digest('hex'),mime:'application/pdf',dimensione_bytes:pendingBytes.length,caricato_da:u};
 const pending=await ok(db.rpc('riserva_documento_verificato_p0',{p_attore:u,p_dati:payload}));
 const pendingBefore=await row('documenti',pending);
 // Rollback switch: fresh sessions on exact published application, same schema.
 const bm=await login(baseline,a.member),bs=await login(baseline,a.staff);
 const resp=await bm.request.get(baseline+'/documenti/'+initialDoc.id);check(resp.ok()&&hash(await resp.body())===before[0],'baseline reads candidate certificate without changing bytes');
 await bs.goto(baseline+'/organi-sociali/archivio?edit='+originalBoard.id);await bs.getByText(originalBoard.oggetto,{exact:false}).first().waitFor();
 check(true,'baseline reads candidate board draft');
 await cert(bm,baseline,person,pendingBytes,/Invio identico già registrato o in corso/);
 check((await ok(db.from('certificati_medici').select('id').eq('documento_id',pending))).length===0,'baseline cannot resume interrupted P322 reservation (expected rollback limitation)');
 assert.deepEqual(await row('documenti',pending),pendingBefore);
 const legacyBytes=await pdf('fresh legacy certificate '+run);await cert(bm,baseline,person,legacyBytes,success);
 const legacyHash=createHash('sha256').update(JSON.stringify(['medical-person-v2',person.toLowerCase()])).update(legacyBytes).digest('hex');
 const legacyDoc=await ok(db.from('documenti').select('*').eq('impronta_invii_p0',legacyHash).single());
 check((await ok(db.from('certificati_medici').select('id').eq('documento_id',legacyDoc.id))).length===1&&await digest('sesto-documenti',legacyDoc.percorso_storage)===hash(legacyBytes),'baseline fresh certificate write compatible');
 const legacyBoard=await board(bs,baseline,'Legacy board '+run);
 check((await ok(db.from('cda_caricamenti_p322').select('id').eq('verbale_id',legacyBoard.id))).length===0,'baseline writes board without recovery reservation (expected rollback limitation)');
 const legacyPaths=[legacyBoard.percorso_docx,legacyBoard.percorso_docx.replace('.docx','.anteprima.pdf'),legacyBoard.percorso_docx.replace('.docx','.deliberato.pdf')];const legacyDigests=await Promise.all(legacyPaths.map(p=>digest('sesto-cda',p)));
 check(legacyDigests[0]===hash(word),'baseline board original bytes available');
 check((await card(bs,baseline,adhesion,'QA invalid '+run,'')).length===0,'baseline incomplete active card rejected by migrated database');
 const legacyCards=await card(bs,baseline,adhesion,'QA valid '+run,'L-'+run);check(legacyCards.length===1,'baseline valid card write compatible');
 const admin=createClient(api,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 await ok(admin.auth.signInWithPassword({email:a.staff.email,password:a.staff.password}));
 const bad=await admin.from('tesseramenti').update({numero_tessera:null}).eq('id',cards[0].id);check(bad.error?.code==='23514','direct API cannot invalidate candidate card');
 // Return to P322 with all database changes retained.
 await cert(cm,candidate,person,pendingBytes,success);
 check((await ok(db.from('certificati_medici').select('id').eq('documento_id',pending))).length===1&&await digest('sesto-documenti',pendingPath)===hash(pendingBytes),'candidate resumes same pending reservation after rollback');
 assert.deepEqual(await row('documenti',snapshot.doc.id),snapshot.doc);
 assert.deepEqual(await row('certificati_medici',snapshot.cert.id),snapshot.cert);
 assert.deepEqual(await row('cda_verbali',snapshot.board.id),snapshot.board);
 assert.deepEqual(await ok(db.from('cda_caricamenti_p322').select('*').eq('id',snapshot.reservation.id).single()),snapshot.reservation);
 assert.deepEqual(await row('tesseramenti',snapshot.card.id),snapshot.card);
 assert.deepEqual(await Promise.all(objects.map(([b,p])=>digest(b,p))),before);
 assert.deepEqual(await Promise.all(legacyPaths.map(p=>digest('sesto-cda',p))),legacyDigests);
 assert.deepEqual(await row('tesseramenti',legacyCards[0].id),legacyCards[0]);
 check(true,'all original candidate rows and 4 Storage hashes preserved; legacy additions retained');
 await cs.goto(candidate+'/organi-sociali/archivio?q='+encodeURIComponent(legacyBoard.oggetto));await cs.getByText(legacyBoard.oggetto,{exact:false}).first().waitFor();
 check(true,'candidate reads new legacy board after return');
 await cs.screenshot({path:out+'/candidate-return.png',fullPage:true});
 report.outcome='CONTROLLED_ONLY';report.reason='Baseline cannot resume reserved medical upload and writes board without durable reservation; unrestricted write rollback not certified.';
}finally{await writeFile(out+'/report.json',JSON.stringify(report,null,2));await browser.close();}
