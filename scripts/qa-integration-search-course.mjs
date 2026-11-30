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
 const client=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 await ok(client.auth.signInWithPassword({email:staff.email,password}));
 const season=await val("update public.stagioni set dal=current_date-30,al=current_date+120 where attiva returning id");
 for(const person of [first.person,second.person])await db.query("insert into public.qualifiche_istruttori(persona_id,titolo) values($1,'QA integration')",[person]);
 for(let i=0;i<13;i++){
  const person=await val("insert into public.persone(nome,cognome) values('QA',$1) returning id",['Integrazione dummy '+i]);
  await db.query("insert into public.qualifiche_istruttori(persona_id,titolo) values($1,'QA integration')",[person]);
 }
 const adhesion=await val("insert into public.adesioni(persona_id,stagione_id,stato) values($1,$2,'attiva') returning id",[student.person,season]);
 const issuer=await ok(client.from('enti_tesseramento_p321').insert({nome:'QA integration '+run,ambito_numero:'globale',numero_obbligatorio:true,numero_case_sensitive:false,regola_scadenza:'manuale'}).select('id').single());
 const today=await val("select current_date::text"),end=await val("select (current_date+90)::text");
 await ok(client.rpc('registra_tesseramenti_p321',{p_ente:issuer.id,p_righe:[{richiesta_id:randomUUID(),adesione_id:adhesion,numero:'QA-'+run,emessa:today,scade:end,stato:'attiva',note:null}]}));
 const catalog=await val("insert into public.corsi(nome,tipo) values($1,'APNEA') returning id",['QA catalogo '+run]);
 const name='Integrazione Máré '+run;
 const edition=await ok(client.from('edizioni_corsi').insert({corso_id:catalog,stagione_id:season,nome:name,inizio:today,fine:end,direttore_id:first.person,stato:'attivo',costo_corso:0}).select('id').single());
 const id=edition.id;
 const enrollment=await val("insert into public.iscrizioni_corsi(edizione_id,persona_id,stato) values($1,$2,'iscritto') returning id",[id,student.person]);
 const assignment=await val("select id from public.assegnazioni_istruttori where edizione_id=$1 and ruolo='responsabile'",[id]);
 const pool=await val("insert into public.piscine(nome) values($1) returning id",['QA integration '+run]);
 const lane=await val("insert into public.corsie(piscina_id,numero) values($1,1) returning id",[pool]);
 const start=new Date(Date.now()+5*86400000).toISOString(),finish=new Date(Date.parse(start)+3600000).toISOString();
 const lesson=await ok(client.rpc('crea_lezione_guidata',{p_edizione:id,p_titolo:'QA integration lesson',p_inizio:start,p_fine:finish,p_piscina:pool,p_corsie:[lane],p_esercizi:null,p_materiale:null}));
 const historical=()=>val("select to_jsonb(i) from public.iscrizioni_corsi i where id=$1",[enrollment]);
 const before=await historical(),snapshot=()=>val("select to_jsonb(e) from public.edizioni_corsi e where id=$1",[id]);
 engine=await chromium.launch();ctx=await engine.newContext({viewport:{width:1440,height:1000}});
 const p=await ctx.newPage(),errors=[];p.on('pageerror',err=>errors.push(err.message));
 await p.goto(origin+'/accedi');await p.locator('input[name=email]').first().fill(staff.email);await p.locator('input[name=password]').fill(password);await p.getByRole('button',{name:'Accedi',exact:true}).click();
 await p.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});
 await p.goto(origin+'/gestionale/corsi?q='+encodeURIComponent('mare integrazione '+run));
 await expect(p.getByRole('link',{name,exact:true})).toBeVisible();
 await p.getByRole('link',{name,exact:true}).click();
 const courseUrl=origin+'/gestionale/corsi/'+id+'?tab=configurazione';
 await p.goto(courseUrl);
 const stale=await ctx.newPage();stale.on('pageerror',err=>errors.push(err.message));await stale.goto(courseUrl);
 for(const page of [p,stale]){await page.getByRole('button',{name:'Modifica configurazione',exact:true}).click();await expect(page.getByRole('dialog',{name:'Modifica configurazione'})).toBeVisible();}
 const panel=p.getByRole('dialog',{name:'Modifica configurazione'});
 await expect(panel.locator('input[name=direttore_atteso]')).toHaveValue(first.person);
 await expect(panel.locator('input[name=stato_atteso]')).toHaveValue('attivo');
 await expect(panel.locator('select[name=stato] option[value=annullato]')).toHaveCount(0);
 await panel.getByRole('searchbox').fill("eva d'angelo");
 const select=panel.locator('select[name=direttore_id]');
 await expect(select.locator('option[value="'+second.person+'"]')).toHaveCount(1);
 await select.selectOption(second.person);
 await panel.getByRole('button',{name:'Salva modifiche',exact:true}).click();
 await p.waitForURL(u=>u.searchParams.get('msg')==='salvato',{timeout:30000});
 const after=await snapshot();assert.equal(after.direttore_id,second.person);
 assert.equal(await val("select id from public.assegnazioni_istruttori where edizione_id=$1 and ruolo='responsabile' and persona_id=$2",[id,second.person]),assignment);
 check(true,'integration: accented edition and instructor searches, single responsible assignment updated in place');
 const oldPanel=stale.getByRole('dialog',{name:'Modifica configurazione'});
 await oldPanel.locator('input[name=nome]').fill('Non sovrascrivere');
 await oldPanel.getByRole('button',{name:'Salva modifiche',exact:true}).click();
 await expect(oldPanel.getByRole('alert')).toContainText('Il corso è stato modificato',{timeout:20000});
 assert.deepEqual(await snapshot(),after);
 check(true,'integration: stale editor cannot overwrite the new responsible or the edition');
 await stale.close({runBeforeUnload:false});
 await p.goto(courseUrl);
 await p.getByRole('button',{name:'Annulla corso',exact:true}).click();
 const cancellation=p.getByRole('dialog',{name:'Annulla corso · '+name});
 await expect(cancellation.getByText('1 lezioni non terminate da annullare',{exact:true})).toBeVisible();
 await cancellation.getByRole('checkbox',{name:'Confermo l’annullamento del corso'}).check();
 await cancellation.getByRole('button',{name:'Annulla definitivamente il corso'}).click();
 await p.waitForURL(u=>u.searchParams.get('msg')==='annullato',{timeout:30000});
 assert.equal((await snapshot()).stato,'annullato');
 assert.equal((await snapshot()).direttore_id,second.person);
 assert.equal(await val("select count(*)::int from public.assegnazioni_istruttori where edizione_id=$1 and ruolo='responsabile' and persona_id=$2",[id,second.person]),1);
 assert.equal(await val("select annullata_il is not null from public.lezioni where id=$1",[lesson]),true);
 assert.equal(await val("select count(*)::int from public.prenotazioni_corsie where lezione_id=$1 and stato='confermata'",[lesson]),0);
 assert.deepEqual(await historical(),before);
 await p.goto(origin+'/gestionale/corsi?q='+encodeURIComponent('mare integrazione '+run)+'&stato=annullato');
 await expect(p.getByRole('link',{name,exact:true})).toBeVisible();
 assert.deepEqual(errors,[]);
 check(true,'integration: guided cancellation after reassignment, history retained, lanes released, filtered course remains searchable');
 await writeFile(output+'/integration-search-course-report.json',JSON.stringify({result:'PASS',checks:report},null,2));
}finally{await ctx?.close();await engine?.close();await db.end();}
