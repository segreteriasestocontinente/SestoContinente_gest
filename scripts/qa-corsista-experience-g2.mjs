// Collaudo esclusivamente locale, dati sintetici. Nessuna credenziale hosted.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import pg from 'pg';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL,anon=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,service=process.env.SUPABASE_SERVICE_ROLE_KEY,dbUrl=process.env.QA_DB_URL;
assert.ok(process.env.QA_ISOLATED_ENV==='true'&&process.env.MEMBER_QA_LOCAL_ONLY==='1'&&url&&dbUrl&&['localhost','127.0.0.1'].includes(new URL(url).hostname)&&['localhost','127.0.0.1'].includes(new URL(dbUrl).hostname)&&anon&&service,'Solo database locale isolato');
const client=key=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}}),db=client(service),guest=client(anon);
const ok=async q=>{const r=await q;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data;};
const denied=async q=>{const r=await q;assert.ok(r.error||Array.isArray(r.data)&&r.data.length===0,'Operazione inattesa consentita');};
const root=new pg.Client({connectionString:dbUrl});await root.connect();
const scalar=async(sql,args=[])=>Object.values((await root.query(sql,args)).rows[0])[0];
try{
 const today=await scalar("select ((now() AT TIME ZONE 'Europe/Rome')::date)::text");
 const date=async n=>scalar("select ($1::date+$2::int)::text",[today,n]);
 const accounts={};
 for(const role of ['amministratore','segreteria','istruttore','socio']){
  const email='riserva-'+randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID();
  const {user}=await ok(db.auth.admin.createUser({email,password,email_confirm:true}));const person=randomUUID();
  await root.query("insert into public.persone(id,nome,cognome,data_nascita) values($1,'QA',$2,'1990-01-01')",[person,role+' '+person]);
  await root.query("insert into public.ruoli_utente(utente_id,ruolo) values($1,$2)",[user.id,role]);
  await root.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'titolare')",[user.id,person]);
  const api=client(anon);await ok(api.auth.signInWithPassword({email,password}));accounts[role]={api,person,user:user.id,email,password};
 }
 const admin=accounts.amministratore,staff=accounts.segreteria,member=accounts.socio,teacher=accounts.istruttore;
 await root.query("update public.stagioni set attiva=false where attiva");
 const season=await scalar("insert into public.stagioni(nome,dal,al,attiva) values($1,$2,$3,true) returning id",['QA riserva '+randomUUID(),await date(-30),await date(90)]);
 const adhesion=await scalar("insert into public.adesioni(persona_id,stagione_id,stato) values($1,$2,'attiva') returning id",[member.person,season]);
 await root.query("insert into public.qualifiche_istruttori(persona_id,titolo) values($1,'QA istruttore')",[teacher.person]);
 const catalog=await scalar("insert into public.corsi(nome,tipo) values($1,'APNEA') returning id",['QA '+randomUUID()]);
 const start=await date(7),end=await date(30);
 const edition=await ok(admin.api.from('edizioni_corsi').insert({corso_id:catalog,stagione_id:season,nome:'QA riserva '+randomUUID(),inizio:start,fine:end,direttore_id:teacher.person,stato:'programmato'}).select('id').single());

 assert.equal(process.env.SC_STRUCTURAL_RPC,'false');assert.equal(process.env.SC_STRUCTURAL_RPC_RELEASE,'false');
 const request=await ok(member.api.rpc('richiedi_iscrizione_corso',{p_edizione:edition.id,p_persona:member.person}));
 await ok(staff.api.from('iscrizioni_corsi').update({riserva_autorizzata_il:'2000-01-01T00:00:00Z'}).eq('id',request).select('id').single());
 const issuerRow={ambito_numero:'globale',numero_obbligatorio:true,numero_case_sensitive:false,regola_scadenza:'manuale'};
 const existing=await ok(admin.api.from('enti_tesseramento_p321').select('id,nome').eq('nome','FIPSAS').maybeSingle());
 const issuer=existing??await ok(admin.api.from('enti_tesseramento_p321').insert({...issuerRow,nome:'FIPSAS'}).select('id,nome').single());
 await ok(admin.api.from('regole_riserva_corso').insert({edizione_id:edition.id,ente_id:issuer.id,eta_minima:14,certificato_richiesto:false,brevetti_ammessi:[],fonte:'Fixture sintetica non normativa'}));
 await root.query("insert into public.provenienza_accettazioni_storiche(persona_id,statuto_accettato,informativa_ricevuta,fonte,verifica_documentale) values($1,true,true,'QA sintetica',true)",[member.person]);
 await ok(staff.api.from('verifiche_riserva_corso').insert({iscrizione_id:request,tutore_verificato:false,requisiti_specifici_verificati:true}));
 await ok(staff.api.rpc('registra_tesseramenti_p321',{p_ente:issuer.id,p_righe:[{richiesta_id:randomUUID(),adesione_id:adhesion,numero:randomUUID(),emessa:today,scade:end,stato:'attiva',note:null}]}));
 assert.equal((await ok(member.api.from('gest_idoneita_riserva').select('esito').eq('id',request).single())).esito.stato,'idonea','Fixture course eligibility');
 const lesson=await scalar("insert into public.lezioni(edizione_id,titolo,inizio,fine) values($1,'QA G2 lezione futura',($2::date+time '12:00') AT TIME ZONE 'Europe/Rome',($2::date+time '13:00') AT TIME ZONE 'Europe/Rome') returning id",[edition.id,start]);
 const family=randomUUID();await root.query("insert into public.persone(id,nome,cognome,data_nascita) values($1,'QA','Familiare G2','2020-01-01')",[family]);
 await root.query("insert into public.relazioni_tutori(minore_id,tutore_id,parentela) values($1,$2,'genitore')",[family,member.person]);
 await root.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'tutore')",[member.user,family]);
 const {chromium,webkit,devices,expect}=await import('@playwright/test');const origin='http://127.0.0.1:3314';
 const login=async(page,account)=>{await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(account.email);await page.locator('input[name=password]').fill(account.password);await page.getByRole('button',{name:'Accedi',exact:true}).click();await page.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});};
 for(const [name,engine,options] of [['desktop',chromium,{viewport:{width:1440,height:1000}}],['tablet',webkit,{...devices['iPad Mini']}],['mobile',webkit,{...devices['iPhone 13']}]]) {
  const browser=await engine.launch({headless:true});try{const ctx=await browser.newContext(options);try{
   const page=await ctx.newPage(),errors=[],navigationTrace=[];let phase='login';
   const safeRoute=raw=>{try{const u=new URL(raw);return u.pathname.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,'[id]');}catch{return '[unavailable]';}};
   const relevant=r=>{const u=new URL(r.url());return u.origin===origin&&(/^(?:\/area-personale|\/richiesta\/stato|\/documenti|\/nuova-password|\/accedi|\/smista)(?:\/|$)/.test(u.pathname)||u.searchParams.has('_rsc'));};
   const note=(kind,r)=>{if(!relevant(r))return;navigationTrace.push({phase,kind,route:safeRoute(r.url()),rsc:new URL(r.url()).searchParams.has('_rsc'),...(kind==='failed'?{failure:r.failure()?.errorText??'unknown'}:{})});};
   page.on('request',r=>note('request',r));page.on('requestfailed',r=>note('failed',r));
   page.on('response',r=>{if(relevant(r))navigationTrace.push({phase,kind:'response',route:safeRoute(r.url()),status:r.status(),rsc:new URL(r.url()).searchParams.has('_rsc')});});
   page.on('pageerror',e=>{errors.push(e.message);console.log('G2 browser error phase',name,phase);});
   await login(page,member);
   phase='dashboard';await page.goto(origin+'/area-personale');const next=page.locator('section').filter({has:page.getByRole('heading',{name:'Prossima lezione',exact:true})});
   await expect(next.getByText('QA G2 lezione futura',{exact:false})).toBeVisible();phase='open-course';await next.getByRole('link',{name:'Apri corso',exact:true}).click();await expect(page).toHaveURL(new RegExp('/area-personale/corsi/'+request));
   await expect(page.getByRole('heading',{name:'Lezioni e presenze',exact:true})).toBeVisible();await expect(page.getByText('QA G2 lezione futura',{exact:true})).toBeVisible();await expect(page.getByRole('heading',{name:'Materiali didattici',exact:true})).toBeVisible();
   phase='calendar';await page.goto(origin+'/area-personale/calendario');await expect(page.getByText('QA G2 lezione futura',{exact:false})).toBeVisible();await expect(page.getByRole('heading',{name:'Calendario personale',exact:true})).toBeVisible();
   const exported=await ctx.request.get(origin+'/area-personale/calendario/esporta');assert.equal(exported.status(),200);assert.match(exported.headers()['cache-control'],/no-store/);const ics=await exported.text();assert.ok(ics.includes('UID:lesson-'+lesson+'@sesto-continente'));assert.ok(ics.includes('T110000Z')||ics.includes('T100000Z'));
   phase='wallet';await page.goto(origin+'/area-personale/profilo?persona='+family);await expect(page.getByRole('heading',{name:'Portafoglio personale',exact:true})).toBeVisible();await expect(page.locator('input[name=persona_id]').first()).toHaveValue(family);await expect(page.locator('input[name=persona_id][value="'+member.person+'"]')).toHaveCount(0);
   phase='wallet-balances';const balanceURL=origin+'/area-personale?tab=quote&persona='+family;
   await page.getByRole('link',{name:'Quote e saldi',exact:true}).click();
   await expect(page).toHaveURL(balanceURL);
   await expect(page.getByText('QA Familiare G2',{exact:true})).toBeVisible();
   // Negative direct-URL case is independent of the preceding client navigation.
   // Keep the balances page alive in the same authenticated context: no cancellation
   // of an in-flight RSC/fallback navigation and no suppressed page errors.
   phase='wallet-denied';const deniedPage=await ctx.newPage();
   deniedPage.on('pageerror',e=>{errors.push(e.message);console.log('G2 browser error phase',name,'wallet-denied-page');});
   deniedPage.on('request',r=>note('request',r));deniedPage.on('requestfailed',r=>note('failed',r));
   deniedPage.on('response',r=>{if(relevant(r))navigationTrace.push({phase,kind:'denied-response',route:safeRoute(r.url()),status:r.status(),rsc:new URL(r.url()).searchParams.has('_rsc')});});
   await deniedPage.goto(origin+'/area-personale/profilo?persona='+teacher.person);
   await expect(deniedPage.getByText('Profilo non disponibile. Seleziona un profilo collegato.',{exact:true})).toBeVisible();
   await expect(deniedPage.locator('input[name=persona_id]')).toHaveCount(0);
   phase='other-account';const other=await browser.newContext(options);try{const p=await other.newPage();await login(p,teacher);const res=await p.goto(origin+'/area-personale/corsi/'+request);assert.equal(res.status(),404);const ex=await other.request.get(origin+'/area-personale/calendario/esporta');if(ex.ok())assert.ok(!(await ex.text()).includes('UID:lesson-'+lesson+'@sesto-continente'));}finally{await other.close();}
   phase='wallet-balances-final';
   await expect(page).toHaveURL(balanceURL);
   await expect(page.getByText('QA Familiare G2',{exact:true})).toBeVisible();
   if(errors.length)console.log('G2 private navigation trace',name,JSON.stringify(navigationTrace.slice(-100)));assert.deepEqual(errors,[]);console.log('PASS G2 '+name+': dashboard, course detail, ICS, authorized wallet, cross-account isolation');
  }finally{await ctx.close();}}finally{await browser.close();}
 }
}finally{await root.end();}
