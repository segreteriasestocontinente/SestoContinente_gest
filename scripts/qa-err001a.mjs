import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createClient} from '@supabase/supabase-js';
import {chromium,webkit,expect} from '@playwright/test';
import {PDFDocument} from 'pdf-lib';
import pg from 'pg';
const e=process.env,apiUrl=new URL(e.NEXT_PUBLIC_SUPABASE_URL),dbUrl=new URL(e.QA_DB_URL),origin='http://127.0.0.1:3314';
assert.equal(e.QA_ISOLATED_ENV,'true');assert.equal(e.MEMBER_QA_LOCAL_ONLY,'1');
assert.equal(e.SC_STRUCTURAL_RPC+'/'+e.SC_STRUCTURAL_RPC_RELEASE,'false/false');
assert.equal(e.SESTO_EMAIL_MODE,'simulate');assert.equal(e.EMAIL_AUTOMATIC_NOTIFICATIONS,'false');
assert.ok(['localhost','127.0.0.1'].includes(apiUrl.hostname)&&apiUrl.port==='54321'&&['localhost','127.0.0.1'].includes(dbUrl.hostname)&&dbUrl.port==='54322'&&dbUrl.pathname==='/postgres');
const db=new pg.Client({connectionString:dbUrl.href});await db.connect();
const client=key=>createClient(apiUrl.href,key,{auth:{persistSession:false,autoRefreshToken:false}});
const service=client(e.SUPABASE_SERVICE_ROLE_KEY),guest=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
const ok=async p=>{const r=await p;if(r.error)throw Error('Local QA: '+r.error.code+' '+r.error.message);return r.data;};
const denied=async(p,label)=>{const r=await p;assert.ok(r.error||Array.isArray(r.data)&&r.data.length===0,label+' unexpectedly succeeded');};
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const date=async n=>val("select ((now() AT TIME ZONE 'Europe/Rome')::date+$1::int)::text",[n]);
const hash=b=>createHash('sha256').update(b).digest('hex');
const medical='/area-personale/certificato/documento/',register='/gestionale/moduli/certificati';
const out=join(e.RUNNER_TEMP,'err001a-screens');await mkdir(out,{recursive:true});
async function account(role,label,birth='1990-01-01'){
 const email='err001a-'+randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID(),{user}=await ok(service.auth.admin.createUser({email,password,email_confirm:true}));
 const person=await val("insert into public.persone(nome,cognome,data_nascita,luogo_nascita) values('QA',$1,$2,'Modena') returning id",[label,birth]);
 await db.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'titolare')",[user.id,person]);
 if(role)await db.query('insert into public.ruoli_utente(utente_id,ruolo) values($1,$2)',[user.id,role]);
 const api=client(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);await ok(api.auth.signInWithPassword({email,password}));
 return {id:user.id,person,email,password,api,label};
}
const pdf=async text=>{const p=await PDFDocument.create();p.addPage().drawText(text);return Buffer.from(await p.save());};
async function document(a,label,category,folder='documenti',linkedPerson=a.person,upload=true){
 const id=randomUUID(),bytes=await pdf(label),path=a.id+'/'+folder+'/'+id+'.pdf';
 const payload={id,nome:label,categoria:category,ambito:'personale',visibilita:'proprietario',utente_id:a.id,persona_id:linkedPerson,percorso_storage:path,mime:'application/pdf',dimensione_bytes:bytes.length,caricato_da:a.id};
 await ok(service.from('documenti').insert(payload));if(upload)await ok(service.storage.from('sesto-documenti').upload(path,bytes,{contentType:'application/pdf'}));
 return {id,bytes,path,label};
}
async function cert(a,label,folder,offset,person=a.person){
 const d=await document(a,label,'Certificato medico',folder,person);
 const c=await ok(service.from('certificati_medici').insert({persona_id:person,documento_id:d.id,rilasciato_il:await date(-60),scade_il:await date(offset)}).select('id').single());
 await ok(service.from('certificati_medici').update({esito_verifica:'valido'}).eq('id',c.id));
 return {...d,cert:c.id};
}
const list=(a,table,id)=>ok(a.api.from(table).select('id').eq('id',id));
const scope=(a,id)=>ok(a.api.rpc('certificati_del_mio_corso',{p_edizione:id}));
async function login(page,a){
 await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(a.email);await page.locator('input[name=password]').fill(a.password);
 await page.getByRole('button',{name:'Accedi',exact:true}).click();
 await page.waitForURL(u=>u.origin===origin&&!['/','/accedi','/smista'].includes(u.pathname),{timeout:30000});
}
const snapshot=async()=>val("select jsonb_build_object('documenti',(select jsonb_agg(to_jsonb(d) order by id) from public.documenti d),'certificati',(select jsonb_agg(to_jsonb(c) order by id) from public.certificati_medici c),'notifiche',(select jsonb_agg(to_jsonb(n) order by id) from public.notifiche n),'objects',(select jsonb_agg(to_jsonb(o)-'last_accessed_at' order by id) from storage.objects o where bucket_id='sesto-documenti'))");
try{
 const admin=await account('amministratore','Admin'),staff=await account('segreteria','Segreteria'),owner=await account('socio','ERR001A Allievo'),guardian=await account('tutore','Tutore'),minor=await account('socio','ERR001A Minore',await val("select (current_date-interval '15 years')::date::text")),teacher=await account('istruttore','Istruttore'),helper=await account('istruttore','Aiuto'),other=await account('istruttore','Non assegnato'),outsider=await account('socio','Estraneo'),disabled=await account('istruttore','Disabilitato');
 await db.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'tutore')",[guardian.id,minor.person]);
 await db.query("insert into public.relazioni_tutori(minore_id,tutore_id,parentela) values($1,$2,'genitore')",[minor.person,guardian.person]);
 const legacy=await cert(owner,'ERR001A-SANITARIO-STORICO','documenti',45),modern=await cert(owner,'ERR001A-SANITARIO-ATTUALE','certificati',90),minorCert=await cert(guardian,'ERR001A-SANITARIO-MINORE','certificati',60,minor.person);
 const normal=await document(owner,'ERR001A-ORDINARIO','Collaudo'),pathOnly=await document(owner,'ERR001A-SANITARIO-PERCORSO','Collaudo','certificati');
 const incomplete=await document(owner,'ERR001A-SANITARIO-INCOMPLETO','Certificato medico','certificati',owner.person,false);
 await db.query("update public.stagioni set attiva=false where attiva");
 const season=await val("insert into public.stagioni(nome,dal,al,attiva) values($1,$2,$3,true) returning id",['ERR001A QA '+randomUUID(),await date(-30),await date(180)]);
 const adhesion=await val("insert into public.adesioni(persona_id,stagione_id,stato) values($1,$2,'attiva') returning id",[owner.person,season]);
 const issuer=(await ok(admin.api.from('enti_tesseramento_p321').select('id').eq('nome','FIPSAS').maybeSingle()))??await ok(admin.api.from('enti_tesseramento_p321').insert({nome:'FIPSAS',ambito_numero:'globale',numero_obbligatorio:true,numero_case_sensitive:false,regola_scadenza:'manuale'}).select('id').single());
 await ok(staff.api.rpc('registra_tesseramenti_p321',{p_ente:issuer.id,p_righe:[{richiesta_id:randomUUID(),adesione_id:adhesion,numero:randomUUID(),emessa:await date(-10),scade:await date(120),stato:'attiva',note:null}]}));
 for(const a of [teacher,helper,other,disabled])await db.query("insert into public.qualifiche_istruttori(persona_id,titolo) values($1,'QA')",[a.person]);
 const course=await val("insert into public.corsi(nome,tipo) values('ERR001A QA corso','APNEA') returning id");
 const edition=await ok(admin.api.from('edizioni_corsi').insert({corso_id:course,stagione_id:season,nome:'ERR001A QA assegnato',inizio:await date(7),fine:await date(30),direttore_id:teacher.person,stato:'programmato'}).select('id').single());
 for(const a of [helper,disabled])await db.query("insert into public.assegnazioni_istruttori(edizione_id,persona_id,ruolo) values($1,$2,'aiuto')",[edition.id,a.person]);
 // P3852 correctly rejects direct confirmed enrollment. Use the actual verified
 // workflow on a future course, with explicit synthetic requirements and evidence.
 await ok(admin.api.from('regole_riserva_corso').insert({edizione_id:edition.id,ente_id:issuer.id,eta_minima:14,certificato_richiesto:true,brevetti_ammessi:[],fonte:'Fixture sintetica non normativa ERR001A'}));
 await db.query("insert into public.provenienza_accettazioni_storiche(persona_id,statuto_accettato,informativa_ricevuta,fonte,verifica_documentale) values($1,true,true,'QA sintetica',true)",[owner.person]);
 const enrollment=await ok(staff.api.rpc('iscrivi_ordinaria_verificata',{p_edizione:edition.id,p_persona:owner.person,p_requisiti_specifici:true,p_tutore:false}));
 assert.equal((await ok(staff.api.from('iscrizioni_corsi').select('stato').eq('id',enrollment).single())).stato,'iscritto');
 await ok(service.auth.admin.updateUserById(disabled.id,{ban_duration:'24h'}));
 // Reproduce the observed archive defect before the migration.
 assert.equal((await list(staff,'gest_elenco_documenti',legacy.id)).length,1);
 assert.equal((await list(owner,'gest_elenco_documenti',modern.id)).length,1);
 console.log('REPRODUCED C01 medical files in general database view');
 const before=await snapshot(),files=[legacy,modern,minorCert,normal,pathOnly];
 await db.query(await readFile(new URL('../docs/release/SEMPL_ERR001A_SANITARIA_CANDIDATE.sql',import.meta.url),'utf8'));
 assert.deepEqual(await snapshot(),before,'migration changed preexisting rows');
 await expect.poll(async()=>{const r=await teacher.api.rpc('certificati_del_mio_corso',{p_edizione:edition.id});return !r.error&&r.data.length===1},{timeout:20000}).toBe(true);
 for(const d of [legacy,modern,minorCert,pathOnly,incomplete]){
  for(const a of [admin,staff,owner,guardian,teacher,other,outsider])assert.equal((await list(a,'gest_elenco_documenti',d.id)).length,0);
 }
 assert.equal((await list(owner,'gest_elenco_documenti',normal.id)).length,1);
 assert.equal((await list(staff,'gest_elenco_documenti',normal.id)).length,1);
 for(const d of files){const b=await ok(service.storage.from('sesto-documenti').download(d.path));assert.equal(hash(Buffer.from(await b.arrayBuffer())),hash(d.bytes));}
 console.log('PASS C01 general view excludes classified, historical, reserved path and incomplete files; normal file retained');
 console.log('PASS C05 preexisting metadata, identifiers, dates, notifications, storage objects and actual SHA256 preserved');
 for(const a of [admin,staff,owner])assert.equal((await list(a,'stato_certificati',modern.cert)).length,1);
 assert.equal((await list(guardian,'stato_certificati',minorCert.cert)).length,1);
 for(const a of [teacher,helper,other,outsider]){assert.equal((await list(a,'certificati_medici',modern.cert)).length,0);assert.equal((await list(a,'documenti',modern.id)).length,0);}
 for(const a of [teacher,helper]){
  const rows=await scope(a,edition.id);assert.equal(rows.length,1);assert.equal(rows[0].persona_id,owner.person);assert.equal(rows[0].certificato_valido,true);assert.equal(rows[0].scade_il,await date(90));
  assert.deepEqual(Object.keys(rows[0]).sort(),['edizione_id','persona_id','nome','cognome','certificato_valido','scade_il'].sort());
 }
 for(const a of [other,outsider,owner,guardian,disabled])assert.equal((await scope(a,edition.id)).length,0);
 await denied(guest.rpc('certificati_del_mio_corso',{p_edizione:edition.id}),'anonymous RPC');
 await denied(teacher.api.schema('sesto_internal').rpc('certificati_istruttore',{p_edizione:edition.id}),'internal schema exposure');
 for(const d of [legacy,modern,minorCert,pathOnly]){
  for(const a of [admin,staff,owner,guardian,teacher,other,outsider]){
   assert.ok((await a.api.storage.from('sesto-documenti').download(d.path)).error,'direct medical download');
   assert.ok((await a.api.storage.from('sesto-documenti').createSignedUrl(d.path,60)).error,'direct medical signed URL');
  }
  await denied(admin.api.from('documenti').update({nome:'Alterazione QA'}).eq('id',d.id).select('id'),'generic medical update');
  await denied(admin.api.from('documenti').delete().eq('id',d.id).select('id'),'generic medical delete');
 }
 assert.equal(await ok(outsider.api.rpc('documento_sanitario',{p_id:modern.id})),false);
 await denied(owner.api.rpc('riserva_documento_verificato_p0',{p_attore:owner.id,p_dati:{}}),'direct reserved mutation');
 await ok(owner.api.storage.from('sesto-documenti').createSignedUrl(normal.path,60));
 console.log('PASS C03 minimal assigned course projection; staff/owner/guardian permissions retained; C04 direct RLS and Storage restrictions');
 const browser=await chromium.launch();
 try{
  for(const a of [admin,staff,owner,guardian,teacher,other,outsider]){
   const ctx=await browser.newContext({viewport:{width:1280,height:900}}),p=await ctx.newPage();await login(p,a);
   for(const d of [legacy,modern,minorCert]){
    const generic=await ctx.request.get(origin+'/documenti/'+d.id,{maxRedirects:0});assert.equal(generic.status(),404);
    const r=await ctx.request.get(origin+medical+d.id+'?download=1',{maxRedirects:0});
    const allowed=a===admin||a===staff||a===owner&&d!==minorCert||a===guardian&&d===minorCert;
    assert.equal(r.status(),allowed?200:404,a.label+' medical route');if(allowed){assert.deepEqual(await r.body(),d.bytes);assert.match(r.headers()['cache-control'],/no-store/);}
   }
   if(a===admin||a===owner){
    await p.goto(origin+'/documenti?q=ERR001A-SANITARIO');await expect(p.getByText('ERR001A-SANITARIO-STORICO',{exact:true})).toHaveCount(0);
    await p.goto(origin+'/documenti?q=ERR001A-ORDINARIO');await expect(p.getByText(normal.label,{exact:true})).toBeVisible();
   }
   if(a===admin||a===staff){await p.goto(origin+register);await expect(p.getByRole('heading',{name:'Certificati medici',exact:true})).toBeVisible();await expect(p.getByText(owner.label,{exact:false}).first()).toBeVisible();}
   if(a===guardian){await p.goto(origin+'/area-personale/certificato?persona='+minor.person);await expect(p.locator('a[href="'+medical+minorCert.id+'"]')).toBeVisible();}
   if(a===teacher){await p.goto(origin+'/istruttore?tab=certificati&edizione='+edition.id);await expect(p.getByRole('heading',{name:'Certificati medici · ERR001A QA assegnato'})).toBeVisible();await expect(p.getByText(owner.label,{exact:false}).first()).toBeVisible();assert.ok(!(await p.locator('body').innerText()).includes(modern.id));}
   await ctx.close();
  }
  const guestCtx=await browser.newContext();const guestResponse=await guestCtx.request.get(origin+medical+modern.id,{maxRedirects:0});assert.ok([302,303,307,308,401,403,404].includes(guestResponse.status()));await guestCtx.close();
  const ctx=await browser.newContext(),p=await ctx.newPage();await login(p,owner);await p.goto(origin+'/area-personale/certificato?persona='+owner.person);
  const bytes=await pdf('ERR001A new upload '+randomUUID());
  await p.locator('input[name=rilasciato_il]').fill(await date(-1));await p.locator('input[name=scade_il]').fill(await date(120));await p.locator('input[name=file]').setInputFiles({name:'qa-new.pdf',mimeType:'application/pdf',buffer:bytes});
  await p.getByRole('button',{name:'Carica certificato',exact:true}).click();await expect(p.getByText('Documento ricevuto, in attesa di verifica amministrativa.')).toBeVisible({timeout:30000});
  const docs=await ok(service.from('documenti').select('id,impronta_invii_p0,percorso_storage').eq('persona_id',owner.person).not('impronta_invii_p0','is',null));
  assert.equal(docs.length,1);assert.match(docs[0].impronta_invii_p0,/^[a-f0-9]{64}$/);assert.equal((await list(owner,'gest_elenco_documenti',docs[0].id)).length,0);
  assert.deepEqual(await (await ctx.request.get(origin+medical+docs[0].id)).body(),bytes);
  await ctx.close();
 }finally{await browser.close();}
 console.log('PASS C02 dedicated existing upload and certificate register; C04 authenticated routes, generic archive denial and byte preservation');
 for(const [name,engine,viewport] of [['desktop',chromium,{width:1280,height:900}],['ipad',webkit,{width:768,height:1024}],['iphone',webkit,{width:390,height:844}]]){
  const b=await engine.launch();try{
   for(const [a,path,heading] of [[staff,register,'Certificati medici'],[teacher,'/istruttore?tab=certificati&edizione='+edition.id,'Certificati medici · ERR001A QA assegnato']]){
    const ctx=await b.newContext({viewport}),p=await ctx.newPage();await login(p,a);await p.goto(origin+path);await expect(p.getByRole('heading',{name:heading,exact:true})).toBeVisible();
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),name+' viewport overflow');
    await p.screenshot({path:join(out,name+'-'+(a===staff?'staff':'teacher')+'.png'),fullPage:true});await ctx.close();
   }
  }finally{await b.close();}
 }
 await db.query("delete from public.assegnazioni_istruttori where edizione_id=$1 and persona_id=$2",[edition.id,helper.person]);
 assert.equal((await scope(helper,edition.id)).length,0);
 await ok(admin.api.from('edizioni_corsi').update({direttore_id:other.person}).eq('id',edition.id));
 assert.equal((await scope(teacher,edition.id)).length,0);assert.equal((await scope(other,edition.id)).length,1);
 await ok(admin.api.from('edizioni_corsi').update({stato:'concluso'}).eq('id',edition.id));
 assert.equal((await scope(other,edition.id)).length,0);
 const oldRoster=await ok(other.api.rpc('allievi_del_mio_corso').eq('edizione_id',edition.id));assert.equal(oldRoster.length,1);assert.equal(oldRoster[0].certificato_valido,null);
 for(const d of files){const b=await ok(service.storage.from('sesto-documenti').download(d.path));assert.equal(hash(Buffer.from(await b.arrayBuffer())),hash(d.bytes));}
 console.log('PASS C03 assignment revocation and completed course masking; C06 desktop, tablet and phone emulation; physical devices and D18 not certified');
}finally{await db.end();}
