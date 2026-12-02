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
 // Additional synthetic scenarios only; no replay of the certified G2 browser suite.
 const pool=await scalar("insert into public.piscine(nome,indirizzo) values('QA G2 piscina','QA indirizzo piscina') returning id");
 await root.query("update public.lezioni set piscina_id=$1 where id=$2",[pool,lesson]);
 const cancelledLesson=await scalar("insert into public.lezioni(edizione_id,titolo,inizio,fine,annullata_il) values($1,'QA G2 lezione annullata',($2::date+time '14:00') AT TIME ZONE 'Europe/Rome',($2::date+time '15:00') AT TIME ZONE 'Europe/Rome',now()) returning id",[edition.id,await date(8)]);
 const held=await scalar("insert into public.lezioni(edizione_id,titolo,inizio,fine) values($1,'QA G2 lezione svolta',now()-interval '2 hours',now()-interval '1 hour') returning id",[edition.id]);
 const presenceId=await scalar("insert into public.presenze(lezione_id,persona_id,presente,nota_didattica) values($1,$2,false,'QA NOTA RISERVATA') returning id",[held,member.person]);
 await root.query("insert into public.quote_associative(persona_id,stagione_id,importo_dovuto) values($1,$2,0) on conflict(persona_id,stagione_id) do update set importo_dovuto=0",[member.person,season]);
 assert.equal(await ok(member.api.rpc('area_soci_accesso')),true);
 const eventArgs=async(title,n,state='aperto',id=null)=>({p_id:id,p_titolo:title,p_destinazione:'QA G2 destinazione',p_descrizione:'Fixture sintetica',p_dal:await date(n),p_al:await date(n+1),p_costo:0,p_posti:10,p_stato:state});
 const createEvent=async(title,n,approved)=>{const event=await ok(admin.api.rpc('area_soci_salva_evento',await eventArgs(title,n)));const reg=await ok(member.api.rpc('area_soci_iscrivi',{p_evento:event,p_persona:member.person}));if(approved)await ok(admin.api.rpc('area_soci_decidi',{p_evento:event,p_iscrizione:reg,p_esito:'approvata'}));return {event,reg};};
 const approved=await createEvent('QA G2 evento approvato',10,true);
 const pending=await createEvent('QA G2 evento in attesa',12,false);
 const cancelled=await createEvent('QA G2 evento annullato',14,true);
 await ok(admin.api.rpc('area_soci_salva_evento',await eventArgs('QA G2 evento annullato',14,'annullato',cancelled.event)));
 assert.equal(await scalar("select stato from public.eventi_soci_iscrizioni where id=$1",[cancelled.reg]),'annullata');
 const privateEvent=await ok(admin.api.rpc('area_soci_salva_evento',await eventArgs('QA G2 evento altrui',16)));
 const individual=await createEvent('QA G2 iscrizione annullata',18,true);
 await ok(admin.api.rpc('area_soci_decidi',{p_evento:individual.event,p_iscrizione:individual.reg,p_esito:'annullata'}));
 const cancelledPending=await createEvent('QA G2 richiesta evento annullato',20,false);
 await ok(admin.api.rpc('area_soci_salva_evento',await eventArgs('QA G2 richiesta evento annullato',20,'annullato',cancelledPending.event)));
 const {chromium,expect}=await import('@playwright/test');
 const {performance}=await import('node:perf_hooks');
 const origin='http://127.0.0.1:3314',baseline='http://127.0.0.1:3315';
 const walletOnly=process.env.G2_WALLET_ONLY==='true';
 const targeted=walletOnly||process.env.G2_RESIDUAL_FIX_ONLY==='true';
 const targetedChecks=new Set(walletOnly?['family wallet selection survives tab change','no browser page errors']:['approved event and exclusion of pending and unrelated events','cancelled event retained and marked','family wallet selection survives tab change','no browser page errors']);
 const failures=[];const check=async(label,fn)=>{if(targeted&&!targetedChecks.has(label))return;try{await fn();console.log('PASS G2 residual '+label);}catch(e){failures.push(label);console.log('FAIL G2 residual '+label+' '+String(e.message).slice(0,1500));}};
 const browser=await chromium.launch();
 try{
 const login=async(ctx,base,account=member)=>{const p=await ctx.newPage();await p.goto(base+'/accedi');await p.locator('input[name=email]').first().fill(account.email);await p.locator('input[name=password]').fill(account.password);await p.getByRole('button',{name:'Accedi',exact:true}).click();await p.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});return p;};
 const open=async(p,base,path)=>{const r=await p.goto(base+path,{waitUntil:'domcontentloaded'});assert.equal(r?.status(),200,path);assert.equal(new URL(p.url()).pathname,path.split('?')[0]);await expect(p.locator('#sc-main h1').first()).toBeVisible();};
 const ctx=await browser.newContext({viewport:{width:1440,height:1000}}),baseCtx=await browser.newContext({viewport:{width:1440,height:1000}});
 const p=await login(ctx,origin),b=targeted?null:await login(baseCtx,baseline);const errors=[];p.on('pageerror',e=>errors.push(e.message));
 let ics='';if(!walletOnly){const calendar=origin+'/area-personale/calendario/esporta';const exported=await ctx.request.get(calendar);assert.equal(exported.status(),200);ics=(await exported.text()).replace(/\r\n /g,'');}
 const block=(kind,id)=>ics.split('BEGIN:VEVENT').find(v=>v.includes('UID:'+kind+'-'+id+'@sesto-continente'))??'';
 await check('cancelled lesson, location and Rome time',async()=>{await open(p,origin,'/area-personale/calendario');const row=p.locator('article').filter({hasText:'QA G2 lezione annullata'});await expect(row.getByText('Annullato · non partecipare')).toBeVisible();await expect(p.locator('article').filter({hasText:'QA G2 lezione futura'})).toContainText('QA G2 piscina');assert.match(block('lesson',cancelledLesson),/STATUS:CANCELLED/);assert.match(block('lesson',lesson),/LOCATION:QA G2 piscina/);});
 await check('approved event and exclusion of pending and unrelated events',async()=>{await open(p,origin,'/area-personale/calendario');await expect(p.getByText('QA G2 evento approvato',{exact:true})).toBeVisible();assert.ok(block('event',approved.event));assert.ok(block('event',approved.event).includes('DTEND;VALUE=DATE:'+(await date(12)).replaceAll('-','')));assert.ok(!block('event',pending.event)&&!block('event',privateEvent)&&!block('event',individual.event));await expect(p.getByText('QA G2 iscrizione annullata',{exact:true})).toHaveCount(0);await expect(p.getByText('QA G2 evento in attesa',{exact:true})).toHaveCount(0);await expect(p.getByText('QA G2 evento altrui',{exact:true})).toHaveCount(0);});
 await check('cancelled event retained and marked',async()=>{await expect(p.locator('article').filter({hasText:'QA G2 evento annullato'}).getByText('Annullato · non partecipare')).toBeVisible({timeout:5000});assert.match(block('event',cancelled.event),/STATUS:CANCELLED/);assert.match(block('event',cancelledPending.event),/STATUS:CANCELLED/);await expect(p.locator('article').filter({hasText:'QA G2 richiesta evento annullato'}).getByText('Annullato · non partecipare')).toBeVisible();});
 await check('recorded attendance and no disclosure of didactic notes',async()=>{await open(p,origin,'/area-personale/corsi/'+request);await expect(p.getByText('0 / 1',{exact:true})).toBeVisible();await expect(p.locator('article').filter({hasText:'QA G2 lezione svolta'}).getByText('Assente',{exact:true})).toBeVisible();await expect(p.getByText('QA NOTA RISERVATA',{exact:false})).toHaveCount(0);await expect(p.getByText('Il dato non certifica l’idoneità didattica o il brevetto.')).toBeVisible();await open(p,origin,'/area-personale/corsi?tab=presenze');await expect(p.locator('article').filter({hasText:'QA G2 lezione svolta'}).getByText('Assente',{exact:true})).toBeVisible();});
 await check('keyboard course detail and calendar download',async()=>{await open(p,origin,'/area-personale');const a=p.getByRole('link',{name:'Apri corso',exact:true}).first();await a.focus();await expect(a).toBeFocused();await a.press('Enter');await expect(p).toHaveURL(origin+'/area-personale/corsi/'+request);await expect(p.getByRole('heading',{name:'Lezioni e presenze'})).toBeVisible();const q=await ctx.newPage();await open(q,origin,'/area-personale/calendario');const exportLink=q.getByRole('link',{name:'Esporta calendario (.ics)'});await exportLink.focus();await expect(exportLink).toBeFocused();const [download]=await Promise.all([q.waitForEvent('download'),exportLink.press('Enter')]);assert.match(download.suggestedFilename(),/\.ics$/);await q.close();});
 await check('family wallet selection survives tab change',async()=>{const q=await ctx.newPage();q.on('pageerror',e=>errors.push(e.message));await open(q,origin,'/area-personale?tab=quote&persona='+family);const tabs=q.getByRole('navigation',{name:'Sezioni area personale'});const tessere=tabs.getByRole('link',{name:'Adesioni e tessere',exact:true});const href=await tessere.getAttribute('href');assert.ok(href?.includes('persona='+family),'Family selection lost in wallet tab link');await tessere.click();await expect(q).toHaveURL(origin+'/area-personale?tab=tessere&persona='+family);await q.getByRole('navigation',{name:'Sezioni area personale'}).getByRole('link',{name:'Brevetti',exact:true}).click();await expect(q).toHaveURL(origin+'/area-personale?tab=brevetti&persona='+family);await q.getByRole('link',{name:'Aggiungi o modifica brevetti esterni'}).click();await expect(q).toHaveURL(origin+'/area-personale/profilo?persona='+family);await expect(q.locator('input[name=persona_id]').first()).toHaveValue(family);await open(q,origin,'/area-personale?tab=quote&persona='+teacher.person);await expect(q.getByRole('alert').filter({hasText:/Profilo non disponibile/})).toBeVisible();const deniedWallet=q.locator('section').filter({has:q.getByRole('heading',{name:'Quote e saldi della stagione',exact:true})});await expect(deniedWallet).toBeVisible();await expect(deniedWallet.locator('article')).toHaveCount(0);await q.close();});
 await check('empty state and action priorities',async()=>{const other=await browser.newContext();try{const q=await login(other,origin,teacher);await open(q,origin,'/area-personale');await expect(q.getByText('Nessuna lezione abilitata in programma.',{exact:true})).toBeVisible();await expect(q.getByText('Nessun corso attivo o richiesta in attesa.',{exact:true})).toBeVisible();await open(p,origin,'/area-personale');const action=p.locator('section').filter({has:p.getByRole('heading',{name:'Azioni da completare',exact:true})});await expect(action.getByText('Certificato mancante',{exact:false}).first()).toBeVisible();}finally{await other.close();}});
 const capture=()=>scalar("select jsonb_build_object('enrollment',(select to_jsonb(i) from public.iscrizioni_corsi i where i.id=$1),'presence',(select to_jsonb(p) from public.presenze p where p.id=$2),'events',(select jsonb_agg(to_jsonb(r) order by r.id) from public.eventi_soci_iscrizioni r where r.utente_id=$3),'links',(select jsonb_agg(to_jsonb(c) order by c.persona_id) from public.collegamenti_persone c where c.utente_id=$3))",[request,presenceId,member.user]);
 const before=await capture();
 await check('comparative performance G1 to G2',async()=>{const median=x=>[...x].sort((a,b)=>a-b)[Math.floor(x.length/2)],results=[];for(const path of ['/area-personale','/area-personale/corsi','/area-personale/calendario','/area-personale/profilo']){const times={baseline:[],candidate:[]};await open(b,baseline,path);await open(p,origin,path);for(let i=0;i<5;i++){for(const key of i%2?['candidate','baseline']:['baseline','candidate']){const t=performance.now();await open(key==='baseline'?b:p,key==='baseline'?baseline:origin,path);times[key].push(performance.now()-t);}}const a=median(times.baseline),c=median(times.candidate);results.push({path,baselineMs:Math.round(a),candidateMs:Math.round(c),pass:c<=a+Math.max(a*.2,100)});}console.log('G2 residual benchmark '+JSON.stringify(results));assert.ok(results.every(x=>x.pass),'G2 performance tolerance exceeded');});
 await check('rollback application G1 on unchanged schema and data',async()=>{await open(b,baseline,'/area-personale/corsi?tab=presenze');await expect(b.locator('article').filter({hasText:'QA G2 lezione svolta'}).getByText('Assente',{exact:true})).toBeVisible();assert.deepEqual(await capture(),before);assert.equal(await scalar("select to_regprocedure('public.anteprima_requisiti_corso_ux(uuid,uuid)') is not null"),true);});
 await check('no browser page errors',async()=>assert.deepEqual(errors,[]));
 await ctx.close();await baseCtx.close();
 }finally{await browser.close();}
 assert.deepEqual(failures,[],'G2 residual criteria not met');
}finally{await root.end();}
