// Residual integration only. No hosted database, no credentials in artifacts.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createClient} from '@supabase/supabase-js';
import pg from 'pg';
const e=process.env,mode=process.argv[2],url=new URL(e.NEXT_PUBLIC_SUPABASE_URL),dbUrl=new URL(e.QA_DB_URL);
assert.ok(e.QA_ISOLATED_ENV==='true'&&e.MEMBER_QA_LOCAL_ONLY==='1'&&e.SC_STRUCTURAL_RPC==='false'&&e.SC_STRUCTURAL_RPC_RELEASE==='false'&&url.hostname==='127.0.0.1'&&url.port==='54321'&&dbUrl.hostname==='127.0.0.1'&&dbUrl.port==='54322');
const db=new pg.Client({connectionString:dbUrl.href});await db.connect();
const client=key=>createClient(url.href,key,{auth:{persistSession:false,autoRefreshToken:false}}),service=client(e.SUPABASE_SERVICE_ROLE_KEY);
const ok=async p=>{const r=await p;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data;};
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const file=join(e.QA_WORK_DIR,'reservation-residual.json');
async function login(a){const api=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);await ok(api.auth.signInWithPassword({email:a.email,password:a.password}));return api;}
const snapshot=id=>val("select jsonb_build_object('iscrizione',(select to_jsonb(i)-'riserva_autorizzata_il'-'riserva_abilitata_il'-'modalita_ordinaria_verificata' from public.iscrizioni_corsi i where i.id=$1),'addebiti',(select jsonb_agg(to_jsonb(a) order by a.id) from public.addebiti_corsi a where a.iscrizione_id=$1),'presenze',(select jsonb_agg(to_jsonb(p) order by p.id) from public.presenze p join public.iscrizioni_corsi i on i.persona_id=p.persona_id join public.lezioni l on l.id=p.lezione_id and l.edizione_id=i.edizione_id where i.id=$1))",[id]);
try{
 if(mode==='seed'){
  const accounts={};
  for(const role of ['amministratore','segreteria','istruttore','socio']){
   const email='rc-'+randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID(),{user}=await ok(service.auth.admin.createUser({email,password,email_confirm:true})),person=randomUUID();
   await db.query("insert into public.persone(id,nome,cognome,data_nascita) values($1,'QA',$2,'1990-01-01')",[person,role+' '+person]);
   await db.query("insert into public.ruoli_utente(utente_id,ruolo) values($1,$2)",[user.id,role]);
   await db.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'titolare')",[user.id,person]);
   accounts[role]={email,password,person,user:user.id};
  }
  const admin=await login(accounts.amministratore),staff=await login(accounts.segreteria),member=accounts.socio,teacher=accounts.istruttore;
  await db.query("update public.stagioni set attiva=false where attiva");
  const season=await val("insert into public.stagioni(nome,dal,al,attiva) values($1,current_date-30,current_date+90,true) returning id",['QA residual '+randomUUID()]);
  const adhesion=await val("insert into public.adesioni(persona_id,stagione_id,stato) values($1,$2,'attiva') returning id",[member.person,season]);
  const issuer=(await ok(admin.from('enti_tesseramento_p321').select('id').eq('nome','FIPSAS').maybeSingle()))??await ok(admin.from('enti_tesseramento_p321').insert({nome:'FIPSAS',ambito_numero:'globale',numero_obbligatorio:true,numero_case_sensitive:false,regola_scadenza:'manuale'}).select('id').single());
  const today=await val("select ((now() AT TIME ZONE 'Europe/Rome')::date)::text"),end=await val("select (current_date+30)::text"),start=await val("select (current_date-7)::text");
  await ok(staff.rpc('registra_tesseramenti_p321',{p_ente:issuer.id,p_righe:[{richiesta_id:randomUUID(),adesione_id:adhesion,numero:randomUUID(),emessa:await val("select (current_date-15)::text"),scade:end,stato:'attiva',note:null}]}));
  await db.query("insert into public.qualifiche_istruttori(persona_id,titolo) values($1,'QA istruttore')",[teacher.person]);
  const catalog=await val("insert into public.corsi(nome,tipo) values($1,'APNEA') returning id",['QA residual '+randomUUID()]);
  const edition=await ok(admin.from('edizioni_corsi').insert({corso_id:catalog,stagione_id:season,nome:'QA corso attivo',inizio:start,fine:end,direttore_id:teacher.person,stato:'attivo'}).select('id').single());
  const enrollment=await ok(staff.from('iscrizioni_corsi').insert({edizione_id:edition.id,persona_id:member.person,stato:'iscritto'}).select('id').single());
  await ok(staff.from('addebiti_corsi').insert({iscrizione_id:enrollment.id,importo_dovuto:100}));
  const lesson=await val("insert into public.lezioni(edizione_id,titolo,inizio,fine) values($1,'QA storico',now()-interval '2 days',now()-interval '2 days'+interval '1 hour') returning id",[edition.id]);
  await ok(staff.from('presenze').insert({lezione_id:lesson,persona_id:member.person,presente:true}));
  await db.query("insert into public.provenienza_accettazioni_storiche(persona_id,statuto_accettato,informativa_ricevuta,fonte,verifica_documentale) values($1,true,true,'QA sintetica',true)",[member.person]);
  await writeFile(file,JSON.stringify({accounts,edition:edition.id,enrollment:enrollment.id,issuer:issuer.id,season,lesson,before:await snapshot(enrollment.id)}),{mode:0o600});
  console.log('PASS fixture corso attivo precedente alla migrazione');
 }else{
  const f=JSON.parse(await readFile(file,'utf8')),admin=await login(f.accounts.amministratore),staff=await login(f.accounts.segreteria),member=await login(f.accounts.socio);
  if(mode==='verify'){
   assert.deepEqual(await snapshot(f.enrollment),f.before,'Migrazione ha alterato dati storici');
   const status=async()=>(await ok(member.from('gest_idoneita_riserva').select('esito').eq('id',f.enrollment).single())).esito.stato;
   assert.equal(await status(),'da_verificare');
   await ok(admin.from('regole_riserva_corso').insert({edizione_id:f.edition,ente_id:f.issuer,eta_minima:14,certificato_richiesto:false,brevetti_ammessi:[],fonte:'Fixture sintetica non normativa'}));
   await ok(staff.from('verifiche_riserva_corso').insert({iscrizione_id:f.enrollment,requisiti_specifici_verificati:true,tutore_verificato:false}));
   assert.equal(await status(),'idonea');
   assert.deepEqual(await snapshot(f.enrollment),f.before,'Verifica ha alterato dati storici');
   console.log('PASS corso attivo: preflight, verifica corrente, storico e addebiti invariati');
  }else if(mode==='benchmark'){
   const {chromium,expect}=await import('@playwright/test'),browser=await chromium.launch();
   const origins={baseline:'http://127.0.0.1:3315',candidate:'http://127.0.0.1:3314',rollback:'http://127.0.0.1:3316'};
   const routes=[['segreteria','/gestionale/corsi/'+f.edition+'?tab=allievi','Iscrivi allievo'],['segreteria','/gestionale/moduli/tesseramenti','Elenco soci'],['istruttore','/istruttore?tab=allievi&edizione='+f.edition,null],['socio','/area-personale/corsi?tab=iscrizioni','Iscrizioni attuali e storiche']];
   const contexts={};
   async function session(role,origin){const context=await browser.newContext({viewport:{width:1440,height:1000}});const page=await context.newPage();await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(f.accounts[role].email);await page.locator('input[name=password]').fill(f.accounts[role].password);await page.getByRole('button',{name:'Accedi',exact:true}).click();await page.waitForURL(u=>!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});return {context,page};}
   async function measure(role,path,heading,key){const origin=origins[key],id=role+key;const {page}=contexts[id]??(contexts[id]=await session(role,origin));const errors=[];const handle=err=>errors.push(err.message);page.on('pageerror',handle);const start=performance.now();try{const response=await page.goto(origin+path,{waitUntil:'domcontentloaded'});assert.equal(response?.status(),200);assert.equal(new URL(page.url()).pathname,path.split('?')[0]);await expect(page.getByRole('heading',{level:1}).first()).toBeVisible();if(heading)await expect(page.getByText(heading,{exact:true}).filter({visible:true}).first()).toBeVisible();if(key==='rollback'||key==='candidate'){if(role==='socio')await expect(page.getByText('Confermata',{exact:true}).filter({visible:true}).first()).toBeVisible();}assert.deepEqual(errors,[]);return performance.now()-start;}finally{page.off('pageerror',handle);}}
   const result=[];
   try{
    for(const [role,path,heading] of routes){
     await measure(role,path,heading,'baseline');await measure(role,path,heading,'candidate');
     const values={baseline:[],candidate:[]};for(let n=0;n<9;n++)for(const key of n%2?['candidate','baseline']:['baseline','candidate'])values[key].push(await measure(role,path,heading,key));
     const median=a=>[...a].sort((a,b)=>a-b)[4];const base=median(values.baseline),head=median(values.candidate);const row={role,path:path.replace(f.edition,'[fixture]'),baselineMs:Math.round(base),candidateMs:Math.round(head),deltaPercent:Math.round((head/base-1)*100),limitMs:Math.round(base+Math.max(150,base*.15))};result.push(row);console.log(JSON.stringify(row));
     await measure(role,path,heading,'rollback');
    }
    await writeFile(join(e.QA_WORK_DIR,'reservation-performance.json'),JSON.stringify(result,null,2));assert.ok(result.every(x=>x.candidateMs<=x.limitMs),'Regressione oltre tolleranza proposta');
    assert.deepEqual(await snapshot(f.enrollment),f.before,'Rollback lettura ha alterato storico');
    console.log('PASS benchmark OFF/OFF e fallback applicativo 60890a4 in lettura su schema consolidato');
   }finally{await browser.close();}
  }else throw Error('Modalità non valida');
 }
}finally{await db.end();}
