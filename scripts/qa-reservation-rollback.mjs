// Only operational fallback writes; uses pre-migration synthetic fixture from certified residual QA.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createClient} from '@supabase/supabase-js';
import {chromium,expect} from '@playwright/test';
import pg from 'pg';
const e=process.env,url=new URL(e.NEXT_PUBLIC_SUPABASE_URL),dbUrl=new URL(e.QA_DB_URL);
assert.ok(e.QA_ISOLATED_ENV==='true'&&e.MEMBER_QA_LOCAL_ONLY==='1'&&e.SESTO_EMAIL_MODE==='simulate'&&e.SC_STRUCTURAL_RPC==='false'&&e.SC_STRUCTURAL_RPC_RELEASE==='false'&&url.hostname==='127.0.0.1'&&url.port==='54321'&&dbUrl.hostname==='127.0.0.1'&&dbUrl.port==='54322');
const f=JSON.parse(await readFile(join(e.QA_WORK_DIR,'reservation-residual.json'),'utf8'));
const db=new pg.Client({connectionString:dbUrl.href});await db.connect();
const ok=async p=>{const r=await p;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data;};
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const login=async a=>{const c=createClient(url.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});await ok(c.auth.signInWithPassword({email:a.email,password:a.password}));return c;};
const staff=await login(f.accounts.segreteria),member=await login(f.accounts.socio);
const snapshot=id=>val("select jsonb_build_object('iscrizione',(select to_jsonb(i)-'riserva_autorizzata_il'-'riserva_abilitata_il'-'modalita_ordinaria_verificata' from public.iscrizioni_corsi i where i.id=$1),'addebiti',(select jsonb_agg(to_jsonb(a) order by a.id) from public.addebiti_corsi a where a.iscrizione_id=$1),'presenze',(select jsonb_agg(to_jsonb(p) order by p.id) from public.presenze p join public.iscrizioni_corsi i on i.persona_id=p.persona_id join public.lezioni l on l.id=p.lezione_id and l.edizione_id=i.edizione_id where i.id=$1))",[id]);
const browser=await chromium.launch();
async function session(a,port){const c=await browser.newContext({viewport:{width:1440,height:1000}}),p=await c.newPage();await p.goto('http://127.0.0.1:'+port+'/accedi');await p.locator('input[name=email]').first().fill(a.email);await p.locator('input[name=password]').fill(a.password);await p.getByRole('button',{name:'Accedi',exact:true}).click();await p.waitForURL(u=>!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});return {c,p};}
const origin=port=>'http://127.0.0.1:'+port,course='/gestionale/corsi/'+f.edition+'?tab=allievi';
const state=async person=>ok(staff.from('iscrizioni_corsi').select('id,stato,iscritta_il,riserva_autorizzata_il').eq('edizione_id',f.edition).eq('persona_id',person).maybeSingle());
async function createReservation(p,port,person){await p.goto(origin(port)+course);await p.getByRole('button',{name:'Iscrivi allievo',exact:true}).click();await p.locator('select[name=persona_id]').selectOption(person);await p.locator('input[name=riserva_tesseramento]').check();await p.getByRole('button',{name:'Conferma iscrizione con riserva',exact:true}).click();await p.waitForURL(u=>u.searchParams.get('msg')==='riserva_registrata');await expect.poll(async()=> (await state(person))?.stato).toBe('in_attesa');return state(person);}
async function verify(p,port,person){await p.goto(origin(port)+course);const row=p.locator('tr').filter({has:p.locator('a[href="/gestionale/soci/'+person+'"]')});await row.getByRole('button',{name:'Verifica requisiti',exact:true}).click();await p.locator('input[name=requisiti_specifici_verificati]').check();await p.getByRole('button',{name:'Salva verifica',exact:true}).click();await p.waitForURL(u=>u.searchParams.get('msg')==='verifica_riserva_salvata');}
try{
 assert.deepEqual(await snapshot(f.enrollment),f.before);
 const a=randomUUID(),b=randomUUID();
 for(const [id,n] of [[a,'Prima del ripristino'],[b,'Durante il ripristino']])await db.query("insert into public.persone(id,nome,cognome,data_nascita) values($1,'QA',$2,'1990-01-01')",[id,n]);
 const candidate=await session(f.accounts.segreteria,3314);
 const old=await createReservation(candidate.p,3314,a);
 await candidate.c.close();
 // Existing data created by the consolidated release must survive switching to the fallback.
 const fallback=await session(f.accounts.segreteria,3316);
 await verify(fallback.p,3316,a);
 const proof=await ok(staff.from('verifiche_riserva_corso').select('iscrizione_id,requisiti_specifici_verificati').eq('iscrizione_id',old.id).single());
 assert.equal(proof.requisiti_specifici_verificati,true);
 assert.deepEqual(await state(a),old);
 const created=await createReservation(fallback.p,3316,b);
 assert.ok(created.riserva_autorizzata_il);
 assert.equal(await val("select count(*)::int from public.adesioni where persona_id in ($1,$2)",[a,b]),0);
 // Operational attendance correction through the fallback, without falsifying presence:
 // save an absence for a completed synthetic lesson after the verified current date.
 const teacher=await session(f.accounts.istruttore,3316);
 const lesson=await val("insert into public.lezioni(edizione_id,titolo,inizio,fine) values($1,'QA rollback assenza',now()-interval '2 minutes',now()-interval '1 minute') returning id",[f.edition]);
 await teacher.p.goto(origin(3316)+'/istruttore?tab=presenze&edizione='+f.edition+'&lezione='+lesson);
 // The person's synthetic surname includes its UUID; use exact form identity instead.
 const form=teacher.p.locator('form').filter({has:teacher.p.locator('input[name=persona_id][value="'+f.accounts.socio.person+'"]')});
 await form.locator('select[name=presente]').selectOption('no');
 await form.locator('textarea[name=nota_didattica]').fill('QA fallback operativo');
 await form.getByRole('button',{name:'Registra presenza',exact:true}).click();
 await teacher.p.waitForURL(u=>u.searchParams.get('msg')==='ok');
 const attendance=await ok(staff.from('presenze').select('id,presente,nota_didattica').eq('lezione_id',lesson).eq('persona_id',f.accounts.socio.person).single());
 assert.equal(attendance.presente,false);assert.equal(attendance.nota_didattica,'QA fallback operativo');
 await teacher.c.close();await fallback.c.close();
 // Return to consolidated app, confirm both reservations survive and write a new verification.
 const back=await session(f.accounts.segreteria,3314);
 await verify(back.p,3314,b);
 assert.deepEqual(await state(a),old);assert.deepEqual(await state(b),created);
 assert.equal((await ok(staff.from('verifiche_riserva_corso').select('requisiti_specifici_verificati').eq('iscrizione_id',created.id).single())).requisiti_specifici_verificati,true);
 assert.equal(await val("select count(*)::int from public.iscrizioni_corsi where edizione_id=$1 and persona_id in ($2,$3)",[f.edition,a,b]),2);
 const after=await snapshot(f.enrollment);
 assert.deepEqual(after.iscrizione,f.before.iscrizione);assert.deepEqual(after.addebiti,f.before.addebiti);
 assert.equal(after.presenze.length,f.before.presenze.length+1);
 for(const original of f.before.presenze)assert.deepEqual(after.presenze.find(x=>x.id===original.id),original);
 assert.equal((await ok(staff.from('presenze').select('id,presente,nota_didattica').eq('id',attendance.id).single())).nota_didattica,'QA fallback operativo');
 const denied=await member.from('iscrizioni_corsi').update({stato:'iscritto'}).eq('id',created.id).select('id');
 assert.ok(denied.error||denied.data?.length===0);
 await back.c.close();
 console.log('PASS rollback operativo mirato: scritture browser candidato → fallback 60890a4 → candidato, riserve, verifiche, assenza, unicità, ACL e storico conservati');
}finally{await browser.close();await db.end();}
