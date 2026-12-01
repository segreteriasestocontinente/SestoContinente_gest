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

 const issuerRow={ambito_numero:'globale',numero_obbligatorio:true,numero_case_sensitive:false,regola_scadenza:'manuale'};
 const existing=await ok(admin.api.from('enti_tesseramento_p321').select('id,nome').eq('nome','FIPSAS').maybeSingle());
 const issuer=existing??await ok(admin.api.from('enti_tesseramento_p321').insert({...issuerRow,nome:'FIPSAS'}).select('id,nome').single());
 const args={p_edizione:edition.id,p_persona:member.person};
 const snapshot=()=>scalar("select count(*)::int from public.iscrizioni_corsi where edizione_id=$1",[edition.id]);
 assert.equal(await snapshot(),0);
 const unconfigured=await ok(member.api.rpc('anteprima_requisiti_corso_ux',args));assert.ok(unconfigured.blocchi.includes('regole_non_configurate'));
 await ok(admin.api.from('regole_riserva_corso').insert({edizione_id:edition.id,ente_id:issuer.id,eta_minima:14,certificato_richiesto:true,brevetti_ammessi:['QA requisito'],fonte:'Fixture sintetica non normativa'}));
 const pre=await ok(member.api.rpc('anteprima_requisiti_corso_ux',args));assert.deepEqual(Object.keys(pre),['blocchi']);
 for(const code of ['tesseramento','certificato_medico','brevetto_propedeutico','privacy','requisiti_specifici'])assert.ok(pre.blocchi.includes(code),code);
 await denied(teacher.api.rpc('anteprima_requisiti_corso_ux',args));await denied(guest.rpc('anteprima_requisiti_corso_ux',args));
 assert.equal(await snapshot(),0);assert.deepEqual(await ok(member.api.rpc('anteprima_requisiti_corso_ux',args)),pre);
 console.log('PASS preview: missing rules, ACL, actual requirements, idempotent read');
 const {chromium,webkit,devices,expect}=await import('@playwright/test');const origin='http://127.0.0.1:3314';
 for(const [name,engine,options] of [['desktop',chromium,{viewport:{width:1440,height:1000}}],['tablet',webkit,{...devices['iPad Mini']}],['mobile',webkit,{...devices['iPhone 13']}]]) {
  const browser=await engine.launch({headless:true});
  try{const context=await browser.newContext(options);
   try{const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(member.email);await page.locator('input[name=password]').fill(member.password);await page.getByRole('button',{name:'Accedi',exact:true}).click();
    await page.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});
    const response=await page.goto(origin+'/area-personale/corsi?tab=catalogo');assert.ok(response?.ok());
    await page.getByRole('button',{name:'Richiedi iscrizione',exact:true}).first().click();const dialog=page.getByRole('dialog');
    await expect(dialog.getByText('Requisiti da verificare',{exact:true})).toBeVisible();
    await expect(dialog.getByText('Certificato medico da verificare o rinnovare',{exact:false})).toBeVisible({timeout:30000});
    await expect(dialog.locator('select[name=persona_id]')).toHaveCount(0);await expect(dialog.getByRole('button',{name:'Conferma richiesta'})).toBeEnabled();
    assert.equal(await snapshot(),0);assert.deepEqual(errors,[]);
   }finally{await context.close();}
  }finally{await browser.close();}console.log('PASS browser '+name+' preflight');
 }
 const request=await ok(member.api.rpc('richiedi_iscrizione_corso',args));const actual=await scalar("select sesto_riserva_privata.blocchi($1::uuid,NULL,false)",[request]);
 assert.deepEqual(actual,pre.blocchi);assert.equal(await snapshot(),1);assert.equal(await ok(member.api.rpc('anteprima_requisiti_corso_ux',args)),null);assert.equal(await scalar("select stato from public.iscrizioni_corsi where id=$1",[request]),'in_attesa');
 console.log('PASS parity and ordinary request remains pending');
}finally{await root.end();}
