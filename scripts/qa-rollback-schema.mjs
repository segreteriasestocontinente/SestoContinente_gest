// Real browser and real JWT, disposable local Supabase only. Sequential devices.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {createClient} from '@supabase/supabase-js';
import {chromium,webkit,devices,expect} from '@playwright/test';
import pg from 'pg';
const {Client}=pg,e=process.env,output='artifacts/continuity';
const api=new URL(e.NEXT_PUBLIC_SUPABASE_URL||'http://invalid'),dbUrl=new URL(e.QA_DB_URL||'http://invalid');
const origin='http://127.0.0.1:3314',local=u=>['localhost','127.0.0.1'].includes(u.hostname);
assert.ok(e.QA_ISOLATED_ENV==='true'&&e.MEMBER_QA_LOCAL_ONLY==='1'&&e.SESTO_EMAIL_MODE==='simulate');
assert.equal(e.SC_STRUCTURAL_RPC,'false');assert.equal(e.SC_STRUCTURAL_RPC_RELEASE,'false');
assert.ok(local(api)&&api.port==='54321'&&local(dbUrl)&&dbUrl.port==='54322'&&dbUrl.pathname==='/postgres');
assert.ok(e.SUPABASE_SERVICE_ROLE_KEY&&e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
await mkdir(output,{recursive:true});
const admin=createClient(api.href,e.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const db=new Client({connectionString:dbUrl.href});await db.connect();
const password='QA-Local-'+randomUUID(),run=randomUUID().slice(0,8),report=[];
const check=(condition,label)=>{assert.ok(condition,label);report.push(label);console.log('PASS '+label);};
async function ok(query){const {data,error}=await query;if(error)throw Error(error.code+' '+error.message);return data;}
async function val(sql,args=[]){return Object.values((await db.query(sql,args)).rows[0])[0];}
async function account(role,suffix){
 const email='continuity-'+run+'-'+suffix+'@example.invalid';
 const {user}=await ok(admin.auth.admin.createUser({email,password,email_confirm:true}));
 const person=randomUUID();
 await db.query('insert into public.persone(id,nome,cognome) values($1,$2,$3)',[person,'QA','QA Integration '+suffix]);
 await db.query("insert into public.collegamenti_persone values($1,$2,'titolare')",[user.id,person]);
 await db.query('insert into public.ruoli_utente(utente_id,ruolo) values($1,$2)',[user.id,role]);
 return {email,id:user.id,person};
}
let engine,ctx;
try{
 const staff=await account('amministratore','staff'),student=await account('socio','student'),first=await account('istruttore','first'),second=await account('istruttore','second');
 await db.query("update public.persone set nome='Éva',cognome='D’Angelo' where id=$1",[second.person]);
 await db.query("update public.persone set nome='Àda',cognome='D’Amico',data_nascita='1990-01-01' where id=$1",[student.person]);
 const client=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 await ok(client.auth.signInWithPassword({email:staff.email,password}));
 const season=await val("update public.stagioni set dal=current_date-30,al=current_date+120 where attiva returning id");
 for(const person of [first.person,second.person])await db.query("insert into public.qualifiche_istruttori(persona_id,titolo) values($1,'QA integration')",[person]);
 for(let i=0;i<13;i++){
  const person=await val("insert into public.persone(nome,cognome) values('QA',$1) returning id",['Integrazione dummy '+i]);
  await db.query("insert into public.qualifiche_istruttori(persona_id,titolo) values($1,'QA integration')",[person]);
 }
 const existing=await ok(client.from('enti_tesseramento_p321').select('id').eq('nome','FIPSAS').maybeSingle());
 const issuer=existing??await ok(client.from('enti_tesseramento_p321').insert({nome:'FIPSAS',ambito_numero:'globale',numero_obbligatorio:true,numero_case_sensitive:false,regola_scadenza:'manuale'}).select('id').single());
 const today=await val("select current_date::text"),end=await val("select (current_date+90)::text");
 const future=await val("select (current_date+7)::text");
 const catalog=await val("insert into public.corsi(nome,tipo) values($1,'APNEA') returning id",['QA catalogo '+run]);
 const name='Integrazione Máré '+run;
 const edition=await ok(client.from('edizioni_corsi').insert({corso_id:catalog,stagione_id:season,nome:name,inizio:future,fine:end,direttore_id:first.person,stato:'attivo',costo_corso:0}).select('id').single());
 const id=edition.id;
 await ok(client.from('regole_riserva_corso').insert({edizione_id:id,ente_id:issuer.id,eta_minima:14,certificato_richiesto:false,brevetti_ammessi:[],fonte:'QA sintetica, non normativa'}));
 // Data created on the upgraded schema before switching to the recovery application.
 const enrollment=(await ok(client.from('iscrizioni_corsi').insert({edizione_id:id,persona_id:student.person,stato:'in_attesa',riserva_autorizzata_il:new Date().toISOString()}).select('id').single())).id;
 const debt=(await ok(client.from('addebiti_corsi').insert({iscrizione_id:enrollment,importo_dovuto:100}).select('id').single())).id;
 const snap=()=>val("select to_jsonb(i) from public.iscrizioni_corsi i where id=$1",[enrollment]);
 const before=await snap(),beforeDebt=await val("select to_jsonb(a) from public.addebiti_corsi a where id=$1",[debt]);
 assert.equal(before.stato,'in_attesa');
 assert.equal(await val("select count(*)::int from public.adesioni where persona_id=$1",[student.person]),0);
 engine=await chromium.launch();ctx=await engine.newContext({viewport:{width:1440,height:1000}});
 const p=await ctx.newPage(),errors=[];p.on('pageerror',err=>errors.push(err.message));
 await p.goto(origin+'/accedi');await p.locator('input[name=email]').first().fill(staff.email);await p.locator('input[name=password]').fill(password);await p.getByRole('button',{name:'Accedi',exact:true}).click();
 await p.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});
 await p.getByRole('button',{name:'Ricerca globale'}).click();
 const dialog=p.getByRole('dialog',{name:'Cerca nel gestionale'});await dialog.getByRole('searchbox').fill(run);
 await expect(dialog.getByRole('link',{name,exact:true})).toBeVisible({timeout:30000});
 await dialog.getByRole('link',{name,exact:true}).click();
 await p.goto(origin+'/gestionale/corsi/'+id+'?tab=allievi');
 await expect(p.getByText('D’Amico Àda',{exact:true}).first()).toBeVisible();
 assert.deepEqual(await snap(),before);
 assert.deepEqual(await val("select to_jsonb(a) from public.addebiti_corsi a where id=$1",[debt]),beforeDebt);
 check(true,'rollback: previous read-only global search and upgraded enrollment/debt remain accessible without rewriting data');
 const refused=await client.from('iscrizioni_corsi').update({stato:'iscritto'}).eq('id',enrollment).select('id');
 assert.ok(refused.error,'Missing proofs must remain blocked after rollback');
 await db.query("insert into public.provenienza_accettazioni_storiche(persona_id,statuto_accettato,informativa_ricevuta,fonte,verifica_documentale) values($1,true,true,'QA sintetica',true)",[student.person]);
 await ok(client.from('verifiche_riserva_corso').insert({iscrizione_id:enrollment,tutore_verificato:false,requisiti_specifici_verificati:true}));
 const adhesion=await val("insert into public.adesioni(persona_id,stagione_id,stato) values($1,$2,'attiva') returning id",[student.person,season]);
 await ok(client.rpc('registra_tesseramenti_p321',{p_ente:issuer.id,p_righe:[{richiesta_id:randomUUID(),adesione_id:adhesion,numero:'QA-'+run,emessa:today,scade:end,stato:'attiva',note:null}]}));
 const after=await snap();
 assert.equal(after.id,before.id);assert.equal(after.iscritta_il,before.iscritta_il);assert.equal(after.stato,'iscritto');
 assert.deepEqual(await val("select to_jsonb(a) from public.addebiti_corsi a where id=$1",[debt]),beforeDebt);
 assert.equal(await val("select count(*)::int from public.iscrizioni_corsi where edizione_id=$1 and persona_id=$2",[id,student.person]),1);
 await p.reload();await expect(p.getByText('D’Amico Àda',{exact:true}).first()).toBeVisible();
 assert.deepEqual(errors,[]);
 check(true,'rollback: same enrollment regularizes with verified proof, no duplicate, original date and debt preserved');
 await writeFile(output+'/rollback-compatible-report.json',JSON.stringify({result:'PASS',checks:report},null,2));
}finally{await ctx?.close();await engine?.close();await db.end();}
