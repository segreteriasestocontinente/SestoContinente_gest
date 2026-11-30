// Solo browser e Supabase locale, dati fittizi. Non usa segreti o URL di produzione.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {chromium,webkit,devices} from 'playwright';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL,anon=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,service=process.env.SUPABASE_SERVICE_ROLE_KEY;
const origin='http://127.0.0.1:3314',output='artifacts/member-patch-e2e';
if(process.env.MEMBER_QA_LOCAL_ONLY!=='1'||!url||!['localhost','127.0.0.1'].includes(new URL(url).hostname)||!anon||!service)throw Error('Solo Supabase locale con credenziali effimere');
await mkdir(output,{recursive:true});
const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}}),password='LocalQA-'+randomUUID(),run=randomUUID().slice(0,8),report=[];
const check=(condition,label)=>{assert.ok(condition,label);report.push(label);console.log('PASS '+label);};
async function ok(query){const {data,error}=await query;if(error)throw Error(error.message);return data;}
async function account(role,suffix=role){
 const email='memberqa-'+run+'-'+suffix+'@example.invalid';
 const {user}=await ok(db.auth.admin.createUser({email,password,email_confirm:true}));
 await ok(db.from('ruoli_utente').insert({utente_id:user.id,ruolo:role}));
 return {id:user.id,email,role};
}
async function person(account,label,relation='titolare'){
 const id=randomUUID();await ok(db.from('persone').insert({id,nome:'Collaudo',cognome:label}));
 if(account)await ok(db.from('collegamenti_persone').insert({persona_id:id,utente_id:account.id,relazione:relation}));
 return {id,label};
}
async function session(a){const c=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false}});await ok(c.auth.signInWithPassword({email:a.email,password}));return c;}
const date=offset=>{const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());const d=new Date(today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10)};
const roleNames=['amministratore','segreteria','istruttore','socio','tutore','consigliere_cda'];
const accounts=await Promise.all(roleNames.map(role=>account(role)));
const [admin,staff,instructor,member,guardian,board]=accounts,other=await account('socio','other');
const people=await Promise.all(accounts.map(a=>person(a,'QA '+a.role,a.role==='tutore'?'tutore':'titolare')));
const [adminPerson,staffPerson,director,student,child,boardPerson]=people,unrelated=await person(other,'QA altro');
const season=(await ok(db.from('stagioni').insert({nome:'QA '+run,dal:date(-30),al:date(120),attiva:false}).select('id').single())).id;
const adhesion=(await ok(db.from('adesioni').insert({persona_id:student.id,stagione_id:season,stato:'da_perfezionare'}).select('id').single())).id;
for(const p of [child,unrelated,director]){
 const ad=(await ok(db.from('adesioni').insert({persona_id:p.id,stagione_id:season,stato:'attiva'}).select('id').single())).id;
 await ok(db.from('tesseramenti').insert({adesione_id:ad,ente:'QA',stato:'attiva',scade_il:date(100),numero_tessera:ad,emessa_il:date(0)}));
}
const catalog=(await ok(db.from('corsi').insert({nome:'QA Apnea '+run,tipo:'APNEA'}).select('id').single())).id;
const editionName='QA Corso '+run;
const edition=(await ok(db.from('edizioni_corsi').insert({corso_id:catalog,stagione_id:season,nome:editionName,inizio:date(0),fine:date(30),direttore_id:director.id,massimo_partecipanti:1,costo_corso:0}).select('id').single())).id;
const studentClient=await session(member),otherClient=await session(other);
// Only when the candidate schema is present: seed an explicitly configured synthetic issuer.
// No production issuer is assumed. Earlier RC test workflows retain their original fixture.
const adminClient=await session(admin);
const issuerProbe=await adminClient.from('enti_tesseramento_p321').select('id').limit(1);
if(!issuerProbe.error){
 await ok(adminClient.from('enti_tesseramento_p321').insert({nome:'QA',ambito_numero:'non_univoco',numero_obbligatorio:false,numero_case_sensitive:true,regola_scadenza:'manuale'}));
}else if(!['PGRST205','42P01'].includes(issuerProbe.error.code))throw Error('Issuer fixture: '+issuerProbe.error.message);
// PostgREST reale, non solo SQL diretto: un socio separato prova la stessa payload del form.
const apiProbe=await otherClient.from('rettifiche_anagrafiche').insert({persona_id:unrelated.id,richiedente_id:other.id,nome:'Collaudo API',cognome:unrelated.label,data_nascita:null,luogo_nascita:null,provincia_nascita:null,stato_nascita:null,sesso_cf:null,codice_fiscale:null},{defaultToNull:false}).select('id').single();
if(apiProbe.error)throw Error('Rettifica PostgREST: '+apiProbe.error.code+' '+apiProbe.error.message);
check(Boolean(apiProbe.data?.id),'Rettifica PostgREST con JWT autentico');
const profile='/area-personale/profilo',courses='/area-personale/corsi',staffCourses='/gestionale/corsi/'+edition;
const browser=await chromium.launch(),mobile=await webkit.launch();
const contexts=[];
try{
 async function context(engine=browser,options={viewport:{width:1440,height:1000}}){
  const ctx=await engine.newContext(options);contexts.push(ctx);const p=await ctx.newPage();return {ctx,p};
 }
 async function login(p,a){
  await p.goto(origin+'/accedi');await p.locator('input[name=email]').first().fill(a.email);await p.locator('input[name=password]').fill(password);
  await p.getByRole('button',{name:'Accedi',exact:true}).click();
  await p.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});
 }
 async function openProfile(p){
  await p.goto(origin+profile);await p.getByRole('heading',{name:'Impostazioni personali',exact:true}).waitFor();
 }
 const rolePaths={amministratore:'/gestionale',segreteria:'/gestionale',istruttore:'/istruttore',socio:'/area-personale',tutore:'/area-personale',consigliere_cda:'/organi-sociali'};
 const rolePages=new Map();
 for(const a of accounts){
  const {p}=await context();await login(p,a);check(new URL(p.url()).pathname===rolePaths[a.role],a.role+' destinazione login corretta');
  await openProfile(p);check(await p.getByRole('heading',{name:'Contatto di emergenza',exact:true}).count()===1,a.role+' vede il profilo collegato');
  check(await p.getByRole('heading',{name:'QA '+a.role+' Collaudo',exact:true}).count()===1,a.role+' vede il nominativo collegato');
  if(!['amministratore','segreteria'].includes(a.role)){
   await p.goto(origin+staffCourses);check(new URL(p.url()).pathname!==staffCourses,a.role+' non accede al corso staff');
   await openProfile(p);
  }
  rolePages.set(a.role,p);
 }
 const p=rolePages.get('socio'),s=rolePages.get('segreteria'),ad=rolePages.get('amministratore');
 const errors=[];for(const x of [p,s,ad])x.on('pageerror',e=>errors.push(e.message));
 // Real authenticated HTTP exports, not a mock of the query builder.
 const exportBase=origin+'/gestionale/esporta/adesioni';
 const filteredExport=await s.request.get(exportBase+'?'+new URLSearchParams({ambito:'filtrato',persona:student.id,stagione:season,filtro_modulo:'stato:da_perfezionare'}));
 check(filteredExport.ok(),'AUD-022 CSV filtrato risponde correttamente');
 const csv=await filteredExport.text();
 check(csv.includes(adhesion)&&csv.includes(student.id)&&!csv.includes(child.id)&&!csv.includes(unrelated.id)&&csv.trim().split(/\r?\n/).length===2,'AUD-022 CSV filtrato contiene esclusivamente la riga attesa');
 const allExport=await s.request.get(exportBase+'?ambito=archivio');
 const fullCsv=await allExport.text();
 check(allExport.ok()&&fullCsv.includes(student.id)&&fullCsv.includes(child.id)&&fullCsv.includes(unrelated.id),'AUD-022 CSV archivio completo distinto');
 const invalidExport=await s.request.get(exportBase+'?ambito=filtrato&persona=invalid');
 check(invalidExport.status()===400,'AUD-022 filtro UUID invalido rifiutato');
 const memberExport=await p.request.get(exportBase+'?ambito=filtrato&persona='+student.id,{maxRedirects:0});
 check(!memberExport.ok(),'AUD-022 socio non autorizzato al CSV staff');

 const legalPath='/gestionale/amministrazione-dati/statuto-privacy';
 await ad.goto(origin+legalPath);await ad.getByRole('heading',{name:'Statuto e privacy',exact:true}).waitFor();
 const originalPrivacy=await ad.locator('textarea[name=testo]').inputValue();
 check(originalPrivacy.includes('FIPSAS')&&originalPrivacy.includes('sestocontinentereggioemilia@gmail.com'),'Informativa ufficiale iniziale corretta');
 const previousPrivacy=await ad.locator('input[name=versione_attesa]').inputValue();
 await ad.locator('textarea[name=testo]').fill(originalPrivacy+'\n\nNota sintetica di collaudo locale.');
 await ad.locator('input[name=conferma]').check();
 await ad.getByRole('button',{name:'Pubblica nuova versione'}).click();
 await ad.getByText('Nuova versione pubblicata.',{exact:true}).waitFor();
 const newVersion=await ad.locator('input[name=versione_attesa]').inputValue();
 check(newVersion!==previousPrivacy,'Modifica genera nuova versione');
 const oldDoc=await ad.request.get(origin+'/informativa-privacy?versione='+previousPrivacy);
 const newDoc=await ad.request.get(origin+'/informativa-privacy?versione='+newVersion);
 check(oldDoc.ok()&&!(await oldDoc.text()).includes('Nota sintetica di collaudo locale.'),'Versione precedente resta invariata');
 check(newDoc.ok()&&(await newDoc.text()).includes('Nota sintetica di collaudo locale.'),'Nuova versione consultabile');
 await s.goto(origin+legalPath);check(new URL(s.url()).pathname!==legalPath,'Segreteria non può modificare informativa');
 await s.goto(origin+'/gestionale/richieste');await s.getByRole('heading',{name:/Adesioni da perfezionare/}).waitFor();
 const queue=s.getByRole('table',{name:'Adesioni da perfezionare'});
 // The dashboard is intentionally a preview of eight alphabetically sorted rows.
 // Integrated migration tests may add legitimate earlier rows.
 if(await queue.getByText('QA socio Collaudo',{exact:true}).count()===0){
  const full=s.getByRole('link',{name:/Vedi elenco completo/});
  await full.waitFor();
  check(await full.count()===1,'Coda domande: accesso elenco completo oltre otto righe');
  await full.click();
  await s.waitForURL(u=>u.pathname==='/gestionale/adesioni-da-gestire');
  await s.goto(origin+'/gestionale/adesioni-da-gestire?tipo=adesioni&q='+encodeURIComponent(student.label));
 }
 const studentQueue=s.getByRole('table',{name:'Adesioni da perfezionare'});
 const studentRow=studentQueue.getByRole('row').filter({has:s.getByRole('link',{name:'QA socio Collaudo',exact:true})});
 await studentRow.waitFor();
 check(await studentRow.count()===1&&await studentRow.getByRole('link',{name:'Gestisci adesione'}).getAttribute('href')==='/gestionale/moduli/adesioni?edit='+adhesion+'&persona='+student.id,'Adesione manuale visibile nella coda domande e collegata al record esatto');
 // Riproduzione Sarah: anagrafica manuale, nessuna domanda online, adesione in stagione attiva senza tessera.
 const activeSeason=(await ok(db.from('stagioni').select('id').eq('attiva',true).maybeSingle()))?.id;
 const qaActive=activeSeason??(await ok(db.from('stagioni').insert({nome:'QA attiva '+run,dal:date(-30),al:date(120),attiva:true}).select('id').single())).id;
 const manual=await person(null,'QA manuale '+run);
 const manualAdhesion=(await ok(db.from('adesioni').insert({persona_id:manual.id,stagione_id:qaActive,stato:'da_perfezionare'}).select('id').single())).id;
 await s.goto(origin+'/gestionale/richieste?q='+encodeURIComponent('QA manuale '+run));
 const manualRow=s.getByRole('table',{name:'Adesioni da perfezionare'}).getByRole('row').filter({hasText:manual.label});
 check(await manualRow.count()===1,'Caso manuale: nominativo visibile senza domanda online');
 await s.goto(origin+'/organi-sociali');
 const boardQueue=s.getByRole('table',{name:'Adesioni da perfezionare'});
 await boardQueue.waitFor();
 if(await boardQueue.getByText(manual.label+' Collaudo',{exact:true}).count()===0){
  const full=s.getByRole('link',{name:/Vedi elenco completo/});
  await full.waitFor();await full.click();
  await s.waitForURL(u=>u.pathname==='/gestionale/adesioni-da-gestire');
  await s.goto(origin+'/gestionale/adesioni-da-gestire?tipo=adesioni&q='+encodeURIComponent(manual.label));
 }
 const boardRow=s.getByRole('table',{name:'Adesioni da perfezionare'}).getByRole('row').filter({has:s.getByRole('link',{name:manual.label+' Collaudo',exact:true})});
 await boardRow.waitFor();
 check(await boardRow.count()===1&&await boardRow.getByRole('link',{name:'Gestisci adesione'}).getAttribute('href')==='/gestionale/moduli/adesioni?edit='+manualAdhesion+'&persona='+manual.id,'Caso manuale: visibile in Organi sociali o relativo elenco completo, record esatto');
 await s.goto(origin+'/gestionale/moduli/tesseramenti?persona='+manual.id);
 const missing=s.getByRole('table',{name:'Registro tesseramenti'}).getByRole('row').filter({hasText:manual.label});
 await missing.getByRole('button',{name:'Registra',exact:true}).click();
 const cardEditor=s.getByRole('region',{name:'Registra tesseramento',exact:true});await cardEditor.waitFor();
 check(await cardEditor.locator('input[name=adesione_id]').inputValue()===manualAdhesion,'Tesseramento mancante: adesione preselezionata');
 await cardEditor.getByRole('button',{name:'Chiudi',exact:true}).click();await cardEditor.waitFor({state:'hidden'});
 async function waitProvince(page,field,expected){
  await page.waitForFunction(([name,value])=>document.querySelector('input[name="'+name+'"]')?.value===value,[field,expected],{timeout:15000});
 }
 // Prove amministrative su form non salvato: non alterano la fixture.
 await ad.goto(origin+'/gestionale/soci/'+student.id+'?tab=anagrafica&modifica=1');
 const identityDialog=ad.getByRole('dialog',{name:/Modifica anagrafica/});
 await identityDialog.locator('input[name=stato_nascita]').fill('Italia');
 await identityDialog.locator('input[name=data_nascita]').fill('2000-01-01');
 await identityDialog.locator('input[name=luogo_nascita]').fill('Maranello');
 await waitProvince(ad,'provincia_nascita','MO');check(true,'Amministratore: provincia di nascita automatica');
 await identityDialog.locator('input[name=stato_residenza]').fill('Italia');
 await identityDialog.locator('input[name=comune]').fill('Bologna');
 await waitProvince(ad,'provincia_residenza','BO');check(true,'Amministratore: provincia di residenza automatica');
 await ad.waitForTimeout(550);await identityDialog.getByRole('button',{name:'Chiudi pannello'}).click();
 await ad.getByRole('button',{name:'Esci senza salvare'}).click();
 await identityDialog.waitFor({state:'hidden'});
 check((await ok(db.from('persone').select('provincia_nascita,provincia_residenza').eq('id',student.id).single())).provincia_nascita===null,'Prova provincia non modifica anagrafica senza salvataggio');
 async function submitCorrection(value){
  const form=p.locator('form').filter({has:p.locator('input[name=nome]')});
  await form.locator('input[name=nome]').fill(value);
  await form.getByRole('button',{name:'Richiedi modifica anagrafica',exact:true}).click();
  const success=p.getByText('Rettifica anagrafica inviata alla segreteria.',{exact:true});
  const failure=form.getByRole('alert');
  try{await success.or(failure).first().waitFor({timeout:15000});assert.ok(await success.isVisible(),'Rettifica UI: '+(await failure.allTextContents()).join(' | '));}
  catch(err){await p.screenshot({path:output+'/rettifica-failure.png',fullPage:true});const probe=await studentClient.from('rettifiche_anagrafiche').select('id,stato,revisione').eq('persona_id',student.id);console.error('QA rettifica: URL',new URL(p.url()).pathname+new URL(p.url()).search,'RLS API',probe.error?.code??'OK','righe',probe.data?.length??0,'alert',await form.getByRole('alert').allTextContents(),'guard',await p.locator('dialog[open].sc-discard-dialog').count());throw err;}
 }
 const emergency=p.locator('section').filter({has:p.getByRole('heading',{name:'Contatto di emergenza',exact:true})});
 await emergency.locator('input[name=emergenza_nome]').fill('Contatto di prova');
 await emergency.locator('input[name=emergenza_telefono]').fill('+39 3331234567');
 await emergency.getByRole('button',{name:'Salva contatto di emergenza'}).click();
 await p.getByText('Contatto di emergenza salvato.',{exact:true}).waitFor();
 check((await ok(db.from('contatti_emergenza').select('nominativo').eq('persona_id',student.id).single())).nominativo==='Contatto di prova','Contatto emergenza persistito');
 await p.reload();await p.locator('input[name=emergenza_telefono]').waitFor();check(await p.locator('input[name=emergenza_telefono]').inputValue()==='+39 3331234567','Contatto emergenza ricaricato');
 check((await ok(otherClient.from('contatti_emergenza').select('persona_id').eq('persona_id',student.id))).length===0,'Contatto emergenza non visibile ad altro socio');
 const gp=rolePages.get('tutore');await gp.locator('input[name=emergenza_nome]').fill('Tutore QA');await gp.locator('input[name=emergenza_telefono]').fill('3331234568');await gp.getByRole('button',{name:'Salva contatto di emergenza'}).click();await gp.getByText('Contatto di emergenza salvato.',{exact:true}).waitFor();
 check((await ok(db.from('contatti_emergenza').select('nominativo').eq('persona_id',child.id).single())).nominativo==='Tutore QA','Tutore aggiorna persona rappresentata');
 await p.locator('input[name=telefono]').fill('3331234569');await p.locator('input[name=email]').fill('recapito@example.invalid');await p.locator('input[name=stato_residenza]').fill('Italia');await p.locator('input[name=comune]').fill('Scandiano');await waitProvince(p,'provincia_residenza','RE');check(true,'Socio: provincia automatica nei recapiti');await p.getByRole('button',{name:'Salva recapiti'}).click();await p.getByText('Recapiti salvati.',{exact:true}).waitFor();
 const savedContact=await ok(db.from('persone').select('email,provincia_residenza').eq('id',student.id).single());check(savedContact.email==='recapito@example.invalid','Recapiti salvati');check(savedContact.provincia_residenza==='RE','Provincia automatica persistita');
 await p.locator('form').filter({has:p.locator('input[name=telefono]')}).getByRole('alert').count().then(n=>check(n===0,'Salvataggio recapiti senza falso errore'));
 await submitCorrection('Collaudo rettificato');
 check(await p.locator('dialog[open].sc-discard-dialog').count()===0,'Nessun falso avviso di modifiche non salvate dopo salvataggi consecutivi');
 check((await ok(db.from('persone').select('nome').eq('id',student.id).single())).nome==='Collaudo','Rettifica non modifica direttamente anagrafica');
 await s.goto(origin+'/gestionale/soci');await s.getByRole('heading',{name:/Rettifiche anagrafiche da verificare/}).waitFor();
 await s.getByRole('link',{name:'QA socio Collaudo rettificato',exact:true}).click();
 await s.getByRole('heading',{name:'Rettifica anagrafica in attesa'}).waitFor();
 const review=s.locator('form').filter({has:s.locator('select[name=esito]')});
 await review.locator('select[name=esito]').selectOption('respinta');
 await review.locator('textarea[name=motivazione_esito]').fill('Verificare il documento');
 await review.getByRole('button',{name:'Conferma esito'}).click();await s.getByText('Rettifica anagrafica elaborata.',{exact:true}).waitFor();
 await openProfile(p);await p.getByText(/Verificare il documento/).waitFor();
 await submitCorrection('Collaudo approvato');
 await s.goto(origin+'/gestionale/soci/'+student.id+'?tab=anagrafica');await s.getByRole('heading',{name:'Rettifica anagrafica in attesa'}).waitFor();
 await s.locator('select[name=esito]').selectOption('applicata');await s.getByRole('button',{name:'Conferma esito'}).click();await s.getByText('Rettifica anagrafica elaborata.',{exact:true}).waitFor();
 check((await ok(db.from('persone').select('nome').eq('id',student.id).single())).nome==='Collaudo approvato','Rettifica approvata e applicata da segreteria');
 await openProfile(p);await p.getByText('Aggiungi brevetto esterno',{exact:true}).click();
 await p.locator('input[name=titolo]').fill('Open Water Diver');await p.locator('input[name=ente]').fill('PADI');await p.locator('input[name=numero_brevetto]').fill('QA-'+run);await p.locator('input[name=centro_rilascio]').fill('Centro QA');
 const patentForm=p.locator('form').filter({has:p.getByRole('button',{name:'Registra brevetto esterno'})});
 await patentForm.locator('input[name=ottenuto_il]').fill(date(1));
 await patentForm.getByRole('button',{name:'Registra brevetto esterno'}).click();
 check(await patentForm.locator('input[name=ottenuto_il]').evaluate(el=>!el.validity.valid),'Data futura brevetto respinta dal browser');
 check(await patentForm.locator('input[name=titolo]').inputValue()==='Open Water Diver','Campi brevetto conservati in caso di errore');
 await patentForm.locator('input[name=ottenuto_il]').fill(date(-1));
 await patentForm.getByRole('button',{name:'Registra brevetto esterno'}).click();
 await p.getByText('Brevetto esterno registrato. È in attesa di verifica.',{exact:true}).waitFor();
 check(await patentForm.locator('input[name=titolo]').inputValue()==='','Form nuovo brevetto svuotato solo dopo successo');
 await p.goto(origin+'/area-personale');await p.getByText('1 brevetti in attesa di verifica',{exact:true}).waitFor();check(true,'Panoramica separa brevetto pendente da verificati');
 const patent=await ok(db.from('brevetti_allievi').select('id,stato_verifica,edizione_id,rilasciato_da_id').eq('persona_id',student.id).eq('origine','esterno').single());
 check(patent.stato_verifica==='in_attesa'&&!patent.edizione_id&&!patent.rilasciato_da_id,'Brevetto esterno senza corso o firma interna');
 await s.goto(origin+'/gestionale/moduli/brevetti?edit='+patent.id);await s.locator('select[name=stato_verifica]').selectOption('verificato');await s.getByRole('button',{name:'Salva modifiche',exact:true}).click();
 await s.waitForURL(u=>u.searchParams.get('msg')==='salvato'||!u.searchParams.has('edit'));
 check((await ok(db.from('brevetti_allievi').select('stato_verifica').eq('id',patent.id).single())).stato_verifica==='verificato','Verifica staff brevetto esterno');
 await openProfile(p);await p.getByText(/Open Water Diver/).waitFor();check(await p.getByText('Modifica brevetto',{exact:true}).count()===0,'Brevetto verificato non alterabile dal socio');
 await p.goto(origin+courses+'?tab=catalogo');await p.getByRole('heading',{name:'I miei corsi',exact:true}).waitFor();
 const courseCard=p.locator('article').filter({has:p.getByRole('heading',{name:editionName,exact:true})});await courseCard.waitFor();
 await courseCard.getByRole('button',{name:'Richiedi iscrizione',exact:true}).dblclick();
 const courseDialog=p.getByRole('dialog',{name:'Richiedi iscrizione · '+editionName});
 await courseDialog.waitFor();await p.waitForTimeout(600);
 check((await ok(db.from('iscrizioni_corsi').select('id').eq('edizione_id',edition).eq('persona_id',student.id))).length===0,'Doppio clic non invia automaticamente la richiesta');
 check(await courseDialog.isVisible(),'Doppio clic mantiene aperta edizione scelta');
 await courseDialog.getByRole('button',{name:'Chiudi pannello'}).click();await courseDialog.waitFor({state:'hidden'});
 await courseCard.getByRole('button',{name:'Richiedi iscrizione',exact:true}).click();await courseDialog.waitFor();
 check(await courseDialog.locator('[name^=emergenza_]').count()===0,'Richiesta senza contatto emergenza');
 check(await courseDialog.locator('select[name=persona_id]').inputValue()===student.id,'Profilo unico preselezionato');
 await courseDialog.getByRole('button',{name:'Richiedi iscrizione',exact:true}).click();await p.getByText('Richiesta d’iscrizione registrata.',{exact:true}).or(p.getByText("Richiesta d'iscrizione registrata.",{exact:true})).waitFor();
 const req=await ok(db.from('iscrizioni_corsi').select('id,stato').eq('edizione_id',edition).eq('persona_id',student.id).single());
 check(req.stato==='in_attesa','Richiesta senza tessera in attesa');
 await p.goto(origin+courses+'?tab=catalogo');await courseCard.waitFor();check(await courseCard.getByRole('button',{name:'Richiedi iscrizione'}).count()===0,'Doppia richiesta disabilitata');
 await courseCard.getByText('Richiesta già inviata: in attesa di approvazione.',{exact:false}).waitFor();
 check(await courseCard.getByRole('link',{name:'Consulta le iscrizioni',exact:true}).getAttribute('href')==='/area-personale/corsi?tab=iscrizioni','Motivo blocco e collegamento contestuale alle iscrizioni');
 await s.goto(origin+staffCourses+'?tab=allievi');await s.getByRole('heading',{name:editionName,exact:true}).waitFor();
 check(await s.locator('[name=massimo_partecipanti]').count()===0,'Capienza assente dalla scheda corso');
 const requestRow=s.getByRole('row').filter({hasText:'Collaudo approvato'});await requestRow.waitFor();await requestRow.getByRole('button',{name:'Cambia stato'}).click();check(await s.getByRole('dialog').locator('option[value=iscritto]').isDisabled(),'Conferma vietata senza tessera');
 await s.goto(origin+'/gestionale/moduli/adesioni?edit='+adhesion+'&persona='+student.id);
 const adhesionDialog=s.getByRole('dialog',{name:/Modifica adesione/i});
 await adhesionDialog.locator('select[name=stato]').selectOption('attiva');
 await adhesionDialog.getByRole('button',{name:'Salva modifiche',exact:true}).click();
 await s.waitForURL(u=>u.pathname==='/gestionale/soci/'+student.id&&u.searchParams.get('msg')==='elemento_salvato',{timeout:15000});
 const activated=await ok(db.from('adesioni').select('stato,verbale_cda_id').eq('id',adhesion).single());
 check(activated.stato==='attiva'&&activated.verbale_cda_id===null,'Segreteria attiva adesione dal modulo senza delibera');
 await s.getByRole('link',{name:'Registra tesseramento',exact:true}).waitFor();
 check(true,'Scheda adesioni: accesso diretto al tesseramento dopo attivazione');
 await s.getByRole('link',{name:'Registra tesseramento',exact:true}).click();
 const studentCard=s.getByRole('region',{name:'Registra tesseramento',exact:true});await studentCard.waitFor();
 check(await studentCard.locator('input[name=adesione_id]').inputValue()===adhesion,'Segreteria: tessera collegata alla corretta adesione');
 await studentCard.locator('select[name=ente]').selectOption({label:'QA'});
 await studentCard.locator('input[name=numero_tessera]').fill('QA-'+run);
 await studentCard.locator('input[name=scade_il]').fill(date(100));
 await studentCard.locator('input[name=emessa_il]').fill(date(0));
 await studentCard.locator('select[name=stato]').selectOption('attiva');
 await studentCard.getByRole('button',{name:'Conferma',exact:true}).click();
 await s.getByText('Operazione completata.',{exact:true}).waitFor();
 const registeredCard=await ok(db.from('tesseramenti').select('stato,numero_tessera').eq('adesione_id',adhesion).single());
 check(registeredCard.stato==='attiva'&&registeredCard.numero_tessera==='QA-'+run,'Segreteria registra tesseramento dal vero modulo');

 // TESS UI: real configured issuer, atomic batch, sequential and history via browser.
 const tessPath='/gestionale/moduli/tesseramenti';
 await ad.goto(origin+tessPath);
 await ad.getByRole('button',{name:'Impostazioni enti'}).click();
 await ad.getByRole('button',{name:'Nuovo ente'}).click();
 const config=ad.getByRole('form',{name:'Configurazione ente'});
 const newIssuer='QA batch '+run;
 await config.locator('input[name=nome]').fill(newIssuer);
 await config.locator('select[name=ambito]').selectOption('globale');
 await config.locator('select[name=regola]').selectOption('giorni');
 await config.locator('input[name=giorni]').fill('365');
 await config.locator('input[name=default]').check();
 await config.getByRole('button',{name:'Salva ente'}).click();
 await ad.getByText('Configurazione salvata.',{exact:true}).waitFor();
 const batchPersons=[];
 for(let i=0;i<4;i++){const m=await person(null,'QA batch '+run+' '+i);const aid=(await ok(db.from('adesioni').insert({persona_id:m.id,stagione_id:qaActive,stato:'da_perfezionare'}).select('id').single())).id;batchPersons.push({...m,aid});}
 await s.goto(origin+tessPath+'?stagione='+qaActive+'&q='+encodeURIComponent('QA batch '+run));
 check(await s.getByRole('button',{name:'Impostazioni enti'}).count()===0,'TESS configurazione riservata amministratore');
 const rowFor=i=>s.getByTestId('tess-row-'+batchPersons[i].aid);
 await rowFor(0).getByRole('checkbox').check();await rowFor(1).getByRole('checkbox').check();
 await s.getByRole('button',{name:'Registra selezionati'}).click();
 const batch=s.getByRole('region',{name:'Registrazione multipla'});
 await batch.waitFor();check(await batch.locator('input[name=scade_il]').inputValue()===date(364),'TESS suggerimento scadenza dalla configurazione');
 for(let i=0;i<2;i++)await batch.locator('input[name=numero_'+batchPersons[i].aid+']').fill('B-'+run+'-'+i);
 await batch.getByRole('button',{name:'Conferma registrazione multipla'}).click();
 await s.getByText('Operazione completata.',{exact:true}).waitFor();
 check((await ok(db.from('tesseramenti').select('id').in('adesione_id',batchPersons.slice(0,2).map(x=>x.aid)))).length===2,'TESS batch reale salva due tessere');
 await rowFor(2).getByRole('checkbox').check();await rowFor(3).getByRole('checkbox').check();
 await s.getByRole('button',{name:'Registrazione sequenziale'}).click();
 const seq=s.getByRole('region',{name:'Registrazione sequenziale'});
 await seq.locator('input[name=numero_tessera]').fill('S-'+run+'-2');
 await seq.getByRole('button',{name:'Salva e passa al prossimo'}).click();
 await seq.getByText(batchPersons[3].label+' Collaudo',{exact:true}).waitFor();
 await seq.locator('input[name=numero_tessera]').fill('S-'+run+'-3');
 await seq.getByRole('button',{name:'Salva e termina'}).click();
 await s.getByText('Operazione completata.',{exact:true}).waitFor();
 check((await ok(db.from('tesseramenti').select('id').in('adesione_id',batchPersons.map(x=>x.aid)))).length===4,'TESS sequenziale salva entrambe le tessere');
 await s.goto(origin+tessPath+'?stagione='+qaActive+'&q='+encodeURIComponent('QA batch '+run));
 await s.getByRole('button',{name:'Tutti',exact:true}).click();
 await rowFor(0).getByRole('button',{name:'Rinnova',exact:true}).click();
 const renewal=s.getByRole('region',{name:'Rinnova tesseramento',exact:true});
 await renewal.locator('input[name=scade_il]').fill(date(400));
 await renewal.getByRole('button',{name:'Salva modifiche',exact:true}).click();
 await s.getByText('Operazione completata.',{exact:true}).waitFor();
 await rowFor(0).getByRole('button',{name:'Storico',exact:true}).click();
 await s.getByRole('dialog',{name:'Tessere e storico'}).getByText(/Rinnovo ·/).waitFor();
 check(true,'TESS rinnovo conserva lo storico precedente');
 await s.getByRole('dialog',{name:'Tessere e storico'}).getByRole('button',{name:'Chiudi pannello'}).click();

 await s.goto(origin+'/gestionale/soci/'+student.id+'?tab=adesioni');
 await s.getByRole('link',{name:'Gestisci tesseramento',exact:true}).waitFor();
 check(await s.getByRole('link',{name:'Registra tesseramento',exact:true}).count()===0,'Scheda adesioni: evita una nuova tessera quando è già presente');
 await s.goto(origin+staffCourses+'?tab=allievi');await requestRow.getByRole('button',{name:'Cambia stato'}).click();await s.getByRole('dialog').locator('select[name=stato]').selectOption('iscritto');await s.getByRole('dialog').getByRole('button',{name:'Salva',exact:true}).click();
 await s.waitForURL(u=>u.searchParams.has('msg'));check((await ok(db.from('iscrizioni_corsi').select('stato').eq('id',req.id).single())).stato==='iscritto','Segreteria conferma dopo tesseramento');
 await ok(db.from('iscrizioni_corsi').insert({edizione_id:edition,persona_id:child.id,stato:'iscritto'}));
 check((await ok(db.from('iscrizioni_corsi').select('id').eq('edizione_id',edition).eq('stato','iscritto'))).length===2,'Superato precedente limite senza alterarlo');
 // Fixture lezione e incarico, poi lettura e presenza attraverso il browser dell'istruttore.
 await ok(db.from('qualifiche_istruttori').insert({persona_id:director.id,titolo:'QA istruttore'}));
 await ok(db.from('assegnazioni_istruttori').upsert({edizione_id:edition,persona_id:director.id,ruolo:'responsabile'},{onConflict:'edizione_id,persona_id'}));
 const poolName='QA Piscina '+run,pool=(await ok(db.from('piscine').insert({nome:poolName}).select('id').single())).id;
 const lessonTitle='QA Lezione '+run,lesson=(await ok(db.from('lezioni').insert({edizione_id:edition,piscina_id:pool,titolo:lessonTitle,inizio:date(2)+'T18:00:00+01:00',fine:date(2)+'T19:00:00+01:00'}).select('id').single())).id;
 const ip=rolePages.get('istruttore');
 await ip.goto(origin+'/istruttore?tab=lezioni&edizione='+edition);
 await ip.getByRole('heading',{name:lessonTitle,exact:true}).waitFor();
 check(await ip.getByText('Piscina: '+poolName,{exact:true}).count()===1,'Istruttore: piscina della lezione visibile');
 await ip.goto(origin+'/istruttore?tab=presenze&edizione='+edition+'&lezione='+lesson);
 await ip.getByRole('heading',{name:'Registro presenze · '+lessonTitle}).waitFor();
 const participant=ip.locator('article').filter({has:ip.getByRole('heading',{name:'QA socio Collaudo approvato',exact:true})});
 await participant.waitFor();check(await participant.count()===1,'Istruttore vede il corsista confermato dalla segreteria');
 check(await ip.getByText('Piscina: '+poolName,{exact:true}).count()===1,'Istruttore: piscina visibile nel registro');
 check((await ok(db.from('presenze').select('persona_id').eq('lezione_id',lesson))).length===0,'Apertura registro non crea assenze automaticamente');
 await ad.goto(origin+'/gestionale/corsi/nuovo');check(await ad.locator('[name=massimo_partecipanti]').count()===0,'Capienza assente da nuova edizione');
 // Cambio email: l'azione deve rifiutare password errata e non cambiare identificativo.
 await openProfile(p);await p.getByText('Modifica email di accesso',{exact:true}).click();
 const newEmail='memberqa-'+run+'-new@example.invalid';
 await p.locator('input[name=nuova_email]').fill(newEmail);await p.locator('input[name=conferma_email]').fill(newEmail);await p.locator('input[name=password_attuale]').fill('password-errata');
 await p.getByRole('button',{name:'Richiedi cambio email'}).click();await p.getByText('Password attuale non corretta o verifica non disponibile.',{exact:true}).waitFor();
 check((await ok(db.auth.admin.getUserById(member.id))).user.email===member.email,'Password errata non modifica login');
 await p.locator('input[name=password_attuale]').fill(password);await p.getByRole('button',{name:'Richiedi cambio email'}).click();
 await p.getByText(/Richiesta di cambio email avviata/).waitFor({timeout:30000});
 const pending=(await ok(db.auth.admin.getUserById(member.id))).user;
 check(pending.email===member.email,'Login invariato prima delle conferme');
 // Mailpit locale: prova che siano stati inviati due messaggi al vecchio e nuovo indirizzo.
 const mailApi='http://127.0.0.1:54324/api/v1';
 let mail=[];
 for(let i=0;i<30;i++){
  const resp=await fetch(mailApi+'/messages');if(resp.ok)mail=(await resp.json()).messages??[];
  if([member.email,newEmail].every(address=>mail.some(m=>m.To?.some(t=>t.Address===address))))break;
  await new Promise(resolve=>setTimeout(resolve,1000));
 }
 for(const address of [member.email,newEmail])check(mail.some(m=>m.To?.some(t=>t.Address===address)),'Conferma locale inviata a '+(address===member.email?'vecchia email':'nuova email'));
 async function confirmMail(address){
  const msg=mail.find(m=>m.To?.some(t=>t.Address===address));
  const result=await fetch(mailApi+'/message/'+encodeURIComponent(msg.ID));assert.ok(result.ok);
  const data=await result.json(),body=data.HTML??data.Text??'';
  const raw=body.match(/https?:\/\/[^"'<>\s]+\/auth\/v1\/verify\?[^"'<>\s]+/)?.[0];
  assert.ok(raw,'Link email locale non trovato');
  const target=new URL(raw.replaceAll('&amp;','&'));
  assert.ok(['localhost','127.0.0.1'].includes(target.hostname)&&target.port==='54321');
  await p.goto(target.toString(),{waitUntil:'domcontentloaded'});
 }
 await confirmMail(member.email);
 check((await ok(db.auth.admin.getUserById(member.id))).user.email===member.email,'Una sola conferma non modifica login');
 await confirmMail(newEmail);
 const updated=(await ok(db.auth.admin.getUserById(member.id))).user;
 check(updated.id===member.id&&updated.email===newEmail,'Doppia conferma modifica email, UUID invariato');
 check((await ok(db.from('ruoli_utente').select('ruolo').eq('utente_id',member.id))).some(x=>x.ruolo==='socio'),'Ruoli invariati dopo cambio email');
 check((await ok(db.from('collegamenti_persone').select('persona_id').eq('utente_id',member.id))).some(x=>x.persona_id===student.id),'Anagrafica invariata dopo cambio email');
 check(Boolean((await studentClient.auth.signInWithPassword({email:member.email,password})).error),'Vecchia email non accede dopo conferma');
 member.email=newEmail;const fresh=await context();await login(fresh.p,member);check(new URL(fresh.p.url()).pathname==='/area-personale','Nuovo login funzionante da sessione indipendente');await fresh.ctx.close();
 // Registrazione completa con configurazione documentale reale, account sintetico e Mailpit locale.
 const registration=await context(),rp=registration.p,registrationEmail='memberqa-'+run+'-registration@example.invalid';
 await rp.goto(origin+'/registrati');
 const currentPrivacyHref=await rp.locator('a[href^="/informativa-privacy?versione="]').getAttribute('href');
 check(currentPrivacyHref==='/informativa-privacy?versione='+newVersion,'Registrazione usa la nuova versione pubblicata');
 await rp.locator('input[name=email]').fill(registrationEmail);
 await rp.locator('input[name=password]').fill(password);
 await rp.locator('input[name=confirm]').fill(password);
 const regConsent=rp.locator('input[name=presa_visione]'),imageConsent=rp.locator('input[name=immagini]');
 check(await regConsent.evaluate(el=>el.required)&&!await regConsent.isChecked(),'Registrazione: privacy obbligatoria e non preselezionata');
 check(!await imageConsent.evaluate(el=>el.required)&&!await imageConsent.isChecked(),'Registrazione: foto facoltative e non preselezionate');
 await rp.getByRole('button',{name:'Crea account',exact:true}).click();
 check(await regConsent.evaluate(el=>!el.validity.valid),'Registrazione bloccata senza privacy');
 await regConsent.check();await rp.getByRole('button',{name:'Crea account',exact:true}).click();
 await rp.waitForURL(u=>u.pathname==='/registrati'&&u.searchParams.get('ok')==='verifica',{timeout:30000});
 const applicantApi=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false}});
 const before=await applicantApi.auth.signInWithPassword({email:registrationEmail,password});
 check(Boolean(before.error),'Login non consentito prima della conferma email');
 let registrationMail;
 for(let i=0;i<30;i++){
  const res=await fetch(mailApi+'/messages');
  if(res.ok)registrationMail=((await res.json()).messages??[]).find(m=>m.To?.some(t=>t.Address===registrationEmail));
  if(registrationMail)break;await new Promise(resolve=>setTimeout(resolve,1000));
 }
 assert.ok(registrationMail,'Email conferma registrazione locale mancante');
 const mailRes=await fetch(mailApi+'/message/'+encodeURIComponent(registrationMail.ID));assert.ok(mailRes.ok);
 const registrationData=await mailRes.json(),registrationBody=registrationData.HTML??registrationData.Text??'';
 const rawLink=registrationBody.match(/https?:\/\/[^"'<>\s]+\/auth\/v1\/verify\?[^"'<>\s]+/)?.[0];
 assert.ok(rawLink,'Link conferma registrazione non trovato');
 const confirmation=new URL(rawLink.replaceAll('&amp;','&'));
 assert.ok(['localhost','127.0.0.1'].includes(confirmation.hostname)&&confirmation.port==='54321');
 await rp.goto(confirmation.href,{waitUntil:'domcontentloaded'});
 const confirmed=await ok(applicantApi.auth.signInWithPassword({email:registrationEmail,password}));
 check(Boolean(confirmed.user?.email_confirmed_at),'Conferma email reale in Auth locale');
 if(new URL(rp.url()).pathname==='/accedi')await login(rp,{email:registrationEmail});
 await rp.goto(origin+'/richiesta/nuova');
 await rp.getByRole('heading',{name:'Compila la domanda',exact:true}).waitFor();
 const doc=await registration.ctx.request.get(origin+currentPrivacyHref);
 check(doc.ok()&&(await doc.text()).includes('Nota sintetica di collaudo locale.'),'Informativa pubblicata consultabile dal richiedente');
 check(await rp.locator('a[href="https://example.invalid/statuto-qa.pdf"]').count()===1,'Statuto configurato presente nella domanda');
 check(await rp.locator('input[name=privacy_versione_vista]').inputValue()===newVersion,'Domanda usa la stessa versione pubblicata');
 const application=rp.locator('form.sc-application');
 for(const [name,value] of Object.entries({nome:'Elia',cognome:'Registrazione QA '+run,data_nascita:'2000-01-01',luogo_nascita:'Maranello',indirizzo:'Via di prova 1',cap:'41053',comune:'Maranello',telefono:'3331234589'}))await application.locator('input[name='+name+']').fill(value);
 await waitProvince(rp,'provincia_nascita','MO');check(true,'Adesione: provincia di nascita automatica');
 await application.locator('input[name=flag_statuto]').check();
 const privacy=application.locator('input[name=flag_privacy]');
 check(await privacy.evaluate(el=>el.required)&&!await privacy.isChecked(),'Adesione punto 3: conferma privacy obbligatoria e non preselezionata');
 await application.getByRole('button',{name:'Controlla e invia'}).click();
 check(await privacy.evaluate(el=>!el.validity.valid),'Adesione bloccata senza dichiarazione privacy');
 check((await ok(db.from('richieste').select('id').eq('utente_id',confirmed.user.id))).length===0,'Nessuna domanda creata senza privacy');
 await privacy.check();await application.locator('input[name=immagini]').uncheck();
 await application.getByRole('button',{name:'Controlla e invia'}).click();
 const recap=rp.getByRole('dialog',{name:'Riepilogo della domanda'});await recap.waitFor();
 await recap.getByRole('button',{name:'Conferma e invia alla segreteria'}).click();
 await rp.waitForURL(u=>u.pathname==='/richiesta/stato'&&u.searchParams.get('msg')==='inviata',{timeout:30000});
 const submitted=await ok(db.from('richieste').select('stato,flag_statuto,flag_privacy,provincia_nascita,versione_statuto,versione_privacy,immagini_scelta').eq('utente_id',confirmed.user.id).single());
 check(submitted.stato==='inviata'&&submitted.flag_statuto&&submitted.flag_privacy&&submitted.provincia_nascita==='MO'&&submitted.immagini_scelta===false,'Adesione simulata persistita con privacy positiva e foto negative');
 check(submitted.versione_statuto==='QA-STATUTO-1'&&submitted.versione_privacy===newVersion,'Versioni esatte persistite nel database locale');
 await rp.goto(origin+'/gestionale');check(new URL(rp.url()).pathname!=='/gestionale','Richiedente non accede area amministrativa');
 await registration.ctx.close();
 // Controllo responsivo di profilo, corsi e certificati su desktop/iPad/iPhone.
 for(const [name,engine,options] of [['desktop',browser,{viewport:{width:1440,height:1000}}],['ipad',mobile,devices['iPad (gen 7)']],['iphone',mobile,devices['iPhone 13']]]){
  for(const account of accounts){
  const {ctx,p:vp}=await context(engine,options);await login(vp,account);
  for(const [suffix,route,heading] of [['profilo',profile,'Impostazioni personali'],['corsi',courses,'I miei corsi'],...(['amministratore','segreteria'].includes(account.role)?[['tesseramenti','/gestionale/moduli/tesseramenti','Tesseramenti']]:[])]){
   await vp.goto(origin+route);await vp.getByRole('heading',{name:heading,exact:true}).waitFor();
   const dimensions=await vp.evaluate(()=>({body:document.documentElement.scrollWidth,viewport:innerWidth}));
   check(dimensions.body<=dimensions.viewport+2,name+' '+account.role+' '+suffix+' senza overflow');
   if(suffix==='tesseramenti'){
    const row=vp.locator('[data-testid^="tess-row-"]').first();
    await row.waitFor();
    const words=await row.locator('.tess-row-actions button,.sc-status').evaluateAll(nodes=>nodes.flatMap(node=>{
     const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);const broken=[];
     while(walker.nextNode()){
      const text=walker.currentNode;
      for(const m of (text.textContent??'').matchAll(/\S+/g)){
       const range=document.createRange();range.setStart(text,m.index);range.setEnd(text,m.index+m[0].length);
       if(new Set(Array.from(range.getClientRects()).map(rect=>Math.round(rect.top))).size>1)broken.push(m[0]);
      }
     }
     return broken;
    }));
    check(words.length===0,name+' '+account.role+' TESS pulsanti e stati senza parole spezzate: '+words.join(','));
   }
   await vp.screenshot({path:output+'/'+name+'-'+account.role+'-'+suffix+'.png',fullPage:true});
  }
  await ctx.close();
  }
 }
 check(errors.length===0,'Nessuna eccezione JavaScript nei flussi principali');
}finally{
 await writeFile(output+'/report.json',JSON.stringify({passed:report.length,checks:report},null,2));
 await Promise.all(contexts.map(ctx=>ctx.close().catch(()=>{})));
 await Promise.all([browser.close(),mobile.close()]);
}
