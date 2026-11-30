import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {createClient} from '@supabase/supabase-js';
import {chromium,webkit,devices} from 'playwright';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL,service=process.env.SUPABASE_SERVICE_ROLE_KEY;
if(process.env.MEMBER_QA_LOCAL_ONLY!=='1'||!url||!['localhost','127.0.0.1'].includes(new URL(url).hostname)||!service)throw Error('Local QA only');
const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
const out='artifacts/historical-member-inline-e2e';await mkdir(out,{recursive:true});
const report=[],failures=[],origin='http://127.0.0.1:3314',password='LocalQA-'+randomUUID();
async function ok(q){const {data,error}=await q;if(error)throw Error(error.code+' '+error.message);return data;}
async function account(role){const email=randomUUID()+'@example.invalid';const {user}=await ok(db.auth.admin.createUser({email,password,email_confirm:true}));if(role)await ok(db.from('ruoli_utente').insert({utente_id:user.id,ruolo:role}));return {id:user.id,email};}
const check=(condition,label)=>{assert.ok(condition,label);report.push(label);console.log('PASS '+label);};
const staff=await account('segreteria'),admin=await account('amministratore');
const unrelatedPerson=randomUUID();
await ok(db.from('persone').insert({id:unrelatedPerson,nome:'Persona',cognome:'QA estranea '+unrelatedPerson.slice(0,8)}));
const season=(await ok(db.from('stagioni').select('id').eq('attiva',true).single())).id;
const desktop=await chromium.launch(),mobile=await webkit.launch();
try{
 for(const [index,[name,engine,options,actor]] of [
  ['desktop',desktop,{viewport:{width:1440,height:1000}},admin],
  ['ipad',mobile,devices['iPad Pro 11'],staff],
  ['iphone',mobile,devices['iPhone 13'],staff]
 ].entries()){
  const applicant=await account(null),request=randomUUID();let person=randomUUID();
  const baseCF='VRDLGI90A01H50'+(index+1),chars='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ',odd=[1,0,5,7,9,13,15,17,19,21,1,0,5,7,9,13,15,17,19,21,2,4,18,20,11,3,6,8,12,14,16,10,22,25,24,23];
  const cf=baseCF+String.fromCharCode(65+[...baseCF].reduce((n,c,i)=>n+(i%2?(chars.indexOf(c)<10?chars.indexOf(c):chars.indexOf(c)-10):odd[chars.indexOf(c)]),0)%26);
  // Separate namespace from duplicate-approval-e2e; fail closed if any fixture already exists.
  check((await ok(db.from('persone').select('id').eq('codice_fiscale',cf))).length===0,name+' fresh independent historical CF fixture');
  const surname='Collaudo '+randomUUID().slice(0,8);
  if(index===0){
   const importer=createClient(url,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
   await ok(importer.auth.signInWithPassword({email:staff.email,password}));
   const batch=await ok(importer.rpc('crea_anteprima_importazione',{p_tipo:'soci',p_base_documentale:true,p_righe:[{dati:{codice_fiscale:cf,nome:'Mario',cognome:surname,data_nascita:'1990-01-01',luogo_nascita:'Reggio Emilia',telefono:'000111'},errori:[]}]}));
   check(await ok(importer.rpc('conferma_importazione',{p_batch:batch}))===1,'cross candidate historical import committed');
   person=(await ok(db.from('persone').select('id').eq('codice_fiscale',cf).single())).id;
   await ok(db.from('persone').update({indirizzo:'Via Storica QA',comune:'Reggio Emilia',cap:'42100'}).eq('id',person));
   check((await ok(db.from('provenienza_accettazioni_storiche').select('persona_id').eq('persona_id',person))).length===1,'cross candidate import provenance preserved');
  }else{
  await ok(db.from('persone').insert({id:person,nome:'Mario',cognome:surname,data_nascita:'1990-01-01',codice_fiscale:cf,email:index===0?null:applicant.email,luogo_nascita:'Reggio Emilia',indirizzo:'Via Storica QA',comune:'Reggio Emilia',cap:'42100',telefono:'000111'}));
  }
  const ad=await ok(db.from('adesioni').insert({persona_id:person,stagione_id:season,stato:'da_perfezionare',note:'Storico QA da conservare'}).select('id,stato,data_approvazione,note').single());
  const historicalFields='id,nome,cognome,data_nascita,codice_fiscale,email,luogo_nascita,indirizzo,comune,cap,telefono';
  const historical=await ok(db.from('persone').select(historicalFields).eq('id',person).single());
  await ok(db.from('richieste').insert({id:request,utente_id:applicant.id,stato:'in_verifica',nome:'Mario',cognome:surname,data_nascita:'1990-01-01',luogo_nascita:'Reggio Emilia',codice_fiscale:cf,indirizzo:'Via QA',cap:'42100',comune:'Reggio Emilia',telefono:'000',presa_visione:true,informativa_versione:'QA',flag_statuto:true,flag_privacy:true,versione_statuto:'QA',versione_privacy:'QA'}));
  const ctx=await engine.newContext(options);const p=await ctx.newPage();const errors=[],requestFailures=[];let phase='login';
  p.on('requestfailed',req=>{const h=req.headers();const record={phase,path:new URL(req.url()).pathname,type:req.resourceType(),rsc:h.rsc==='1',prefetch:h['next-router-prefetch']==='1'||Boolean(h['next-router-segment-prefetch']),failure:req.failure()?.errorText};requestFailures.push(record);console.error(name+' requestfailed: '+JSON.stringify(record));});
  p.on('pageerror',e=>{errors.push({phase,route:new URL(p.url()).pathname,message:e.message,stack:e.stack,recentFailures:requestFailures.slice(-5)});console.error(name+' pageerror: '+e.message+'\n'+(e.stack??''));});
  try{
   await p.goto(origin+'/accedi');await p.locator('input[name=email]').first().fill(actor.email);await p.locator('input[name=password]').fill(password);await p.getByRole('button',{name:'Accedi',exact:true}).click();
   await p.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});
   await p.getByRole('heading',{level:1}).first().waitFor({state:'visible'});
   await p.waitForLoadState('load');
   phase='open-practice';
   await p.goto(origin+'/gestionale/richieste/'+request);
   const button=p.getByRole('button',{name:'Collega anagrafica e approva',exact:true});await button.waitFor();
   const panel=p.getByRole('region',{name:'Collegamento al socio già presente'});
   await panel.waitFor();
   check(await panel.getByText('Mario '+surname,{exact:true}).isVisible(),name+' historical member displayed inline');
   check(await panel.getByText(cf,{exact:true}).isVisible(),name+' historical CF displayed inline');
   check(await panel.getByText('01/01/1990',{exact:true}).isVisible(),name+' historical birth date displayed inline');
   check(await panel.locator('textarea[name=motivo_interno]').count()===1,name+' motivation in same panel');
   check(await panel.locator('a').count()===0&&ctx.pages().length===1,name+' no new tab or navigation required');
   check(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2),name+' inline panel fits viewport');
   check(await button.isDisabled(),name+' initial confirmation required');
   await p.locator('input[name=verifiche_confermate]').check();check(await button.isDisabled(),name+' explicit linkage required');
   await p.locator('input[name=collegamento_confermato]').check();check(await button.isDisabled(),name+' reason required');
   await p.locator('textarea[name=motivo_interno]').fill('123456789');check(await button.isDisabled(),name+' nine characters rejected');
   await p.locator('textarea[name=motivo_interno]').fill('Identita verificata in collaudo.');
   check(await button.isEnabled(),name+' enabled after confirmations');
   const actionLayout=await p.locator('form[data-dirty-form] .form-actions').evaluate(el=>({width:el.clientWidth,buttons:[...el.querySelectorAll('button')].map(b=>({top:b.offsetTop,width:b.getBoundingClientRect().width,height:b.getBoundingClientRect().height,overflow:b.scrollWidth>b.clientWidth+2,wordBreak:getComputedStyle(b).wordBreak,overflowWrap:getComputedStyle(b).overflowWrap}))}));
   check(actionLayout.buttons.length===3&&actionLayout.buttons.every(b=>!b.overflow&&b.wordBreak==='normal'&&b.overflowWrap==='normal'),name+' decision labels do not break within words');
   if(name==='iphone')check(new Set(actionLayout.buttons.map(b=>b.top)).size===3&&actionLayout.buttons.every(b=>b.width>=actionLayout.width-2&&b.height>=44),name+' full-width stacked touch targets');
   check(new URL(p.url()).pathname==='/gestionale/richieste/'+request&&ctx.pages().length===1,name+' same practice until submit');
   await p.screenshot({path:out+'/'+name+'-before.png',fullPage:true});
   phase='submit-approval';
   await button.click();await p.waitForURL(u=>u.searchParams.get('msg')==='approvata',{timeout:20000});
   await p.getByText('Apri scheda socio',{exact:true}).waitFor();
   const r=await ok(db.from('richieste').select('stato,persona_id').eq('id',request).single());
   check(r.stato==='approvata'&&r.persona_id===person,name+' approval reuses identity');
   const links=await ok(db.from('collegamenti_persone').select('persona_id').eq('utente_id',applicant.id).eq('relazione','titolare'));
   check(links.length===1&&links[0].persona_id===person,name+' one owner link');
   const ads=await ok(db.from('adesioni').select('id,stato,data_approvazione,note').eq('persona_id',person).eq('stagione_id',season));
   assert.deepEqual(ads,[ad]);check(true,name+' existing adhesion and metadata preserved');
   assert.deepEqual(await ok(db.from('persone').select(historicalFields).eq('id',person).single()),historical);check(true,name+' historical identity and contact fields preserved');
   const identities=await ok(db.from('persone').select('id').eq('codice_fiscale',cf));
   check(identities.length===1&&identities[0].id===person,name+' no duplicate person');
   check(new URL(p.url()).pathname==='/gestionale/richieste/'+request&&ctx.pages().length===1,name+' approval stays on same practice');
   const staffApi=createClient(url,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
   await ok(staffApi.auth.signInWithPassword({email:actor.email,password}));
   const replay=await staffApi.rpc('collega_anagrafica_e_approva',{p_id:request,p_persona:person,p_verifiche_confermate:true,p_nota_interna:'QA repeat approval'});
   check(replay.error?.code==='P0001',name+' staff repeat approval rejected');
   // Exercise actual PostgREST with the applicant's JWT, not the service key.
   const api=createClient(url,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
   await ok(api.auth.signInWithPassword({email:applicant.email,password}));
   const own=await ok(api.from('persone').select('id').eq('id',person));
   check(own.length===1&&own[0].id===person,name+' verified account can read linked member');
   const foreign=await api.from('documenti').insert({nome:'QA API',categoria:'Certificato medico',ambito:'personale',visibilita:'proprietario',utente_id:applicant.id,persona_id:unrelatedPerson,percorso_storage:applicant.id+'/certificati/foreign-'+request+'.pdf',mime:'application/pdf',dimensione_bytes:10,caricato_da:applicant.id,impronta_invii_p0:'c'.repeat(64)});
   check(foreign.error?.code==='42501',name+' PostgREST foreign document rejected');
   const linked=await api.from('collegamenti_persone').insert({utente_id:applicant.id,persona_id:person,relazione:'tutore'});
   check(linked.error?.code==='42501',name+' PostgREST direct link rejected');
   const denied=await api.rpc('collega_anagrafica_e_approva',{p_id:request,p_persona:person,p_verifiche_confermate:true,p_nota_interna:'QA direct unauthorized'});
   check(denied.error?.code==='42501',name+' PostgREST approval RPC rejected for member');

   if(index===0){
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const expiry=new Date(today+'T12:00:00Z');expiry.setUTCDate(expiry.getUTCDate()+25);
    const issuer=await ok(staffApi.from('enti_tesseramento_p321').insert({nome:'QA storico '+randomUUID(),ambito_numero:'globale',numero_obbligatorio:true,numero_case_sensitive:false,regola_scadenza:'manuale'}).select('id').single());
    const cardIds=await ok(staffApi.rpc('registra_tesseramenti_p321',{p_ente:issuer.id,p_righe:[{richiesta_id:randomUUID(),adesione_id:ad.id,numero:'QA-'+randomUUID(),emessa:today,scade:expiry.toISOString().slice(0,10),stato:'attiva',note:null}]}));
    check(cardIds.length===1,'cross candidate linked historical adhesion receives a card');
    check((await ok(api.from('tesseramenti').select('id').eq('id',cardIds[0]))).length===1,'cross candidate linked member can read own card');
    check((await ok(db.from('persone').select('id').eq('codice_fiscale',cf))).length===1,'cross candidate no identity duplication after tesseramento');
   }
   await p.screenshot({path:out+'/'+name+'-after.png',fullPage:true});
   check(errors.length===0,name+' no page exceptions: '+JSON.stringify(errors));
  }catch(e){failures.push({name,error:String(e),pageErrors:errors});console.error(name+' QA failure: '+String(e));await p.screenshot({path:out+'/'+name+'-failure.png',fullPage:true}).catch(()=>undefined);}
  finally{await ctx.close();}
 }
}finally{await writeFile(out+'/report.json',JSON.stringify({passed:report.length,checks:report,failures},null,2));await desktop.close();await mobile.close();}
assert.equal(failures.length,0,JSON.stringify(failures));
