// Focused isolated SQL candidate smoke and race gate. Never use hosted DB.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Client}=require('pg');
const url=new URL(process.env.QA_DB_URL||'http://invalid');
assert.equal(process.env.QA_ISOLATED_ENV,'true');
assert.ok(['localhost','127.0.0.1'].includes(url.hostname)&&url.port==='54322'&&url.pathname==='/postgres');
assert.equal(process.env.SC_STRUCTURAL_RPC,'false');assert.equal(process.env.SC_STRUCTURAL_RPC_RELEASE,'false');
const clients=[];
async function open(user){const c=new Client({connectionString:url.href});await c.connect();clients.push(c);await c.query("set statement_timeout='15s'");if(user){await c.query('set role authenticated');await c.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);}return c;}
async function val(c,q,a=[]){return Object.values((await c.query(q,a)).rows[0])[0];}
(async()=>{try{
 const root=await open(),users=Array.from({length:5},()=>randomUUID()),people=users.map(()=>randomUUID());
 const [staffId,studentId,pendingId,instructorId,otherId]=users,[staffPerson,student,pending,director,other]=people;
 for(let i=0;i<users.length;i++){
  await root.query('insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values($1,$2,now(),$3)',[users[i],users[i]+'@example.invalid',{}]);
  await root.query('insert into public.persone(id,nome,cognome) values($1,$2,$3)',[people[i],'QA','CONT003 '+i]);
  await root.query("insert into public.collegamenti_persone values($1,$2,'titolare')",[users[i],people[i]]);
  await root.query('insert into public.ruoli_utente(utente_id,ruolo) values($1,$2)',[users[i],['segreteria','socio','socio','istruttore','socio'][i]]);
 }
 const staff=await open(staffId),member=await open(studentId),requester=await open(pendingId),instructor=await open(instructorId),otherClient=await open(otherId),competitor=await open(staffId);
 // Only a disposable database: select one synthetic active season.
 await root.query('update public.stagioni set attiva=false where attiva');
 const season=await val(root,"insert into public.stagioni(nome,dal,al,attiva) values($1,current_date-30,current_date+120,true) returning id",['QA '+randomUUID()]);
 for(const person of [student,pending,director]){
  const adhesion=await val(root,"insert into public.adesioni(stagione_id,persona_id,stato) values($1,$2,'attiva') returning id",[season,person]);
  if(person!==pending)await root.query("insert into public.tesseramenti(adesione_id,ente,stato,scade_il,numero_tessera,emessa_il) values($1::uuid,'QA','attiva',current_date+100,$1::uuid::text,(now() AT TIME ZONE 'Europe/Rome')::date)",[adhesion]);
 }
 await root.query("insert into public.qualifiche_istruttori(persona_id,titolo) values($1,'QA istruttore')",[director]);
 const cat=await val(staff,"insert into public.corsi(nome,tipo) values($1,'APNEA') returning id",['QA '+randomUUID()]);
 const edition=async()=>val(staff,"insert into public.edizioni_corsi(corso_id,stagione_id,nome,inizio,fine,direttore_id,stato,costo_corso) values($1,$2,$3,current_date-7,current_date+30,$4,'attivo',0) returning id",[cat,season,'QA '+randomUUID(),director]);
 const assign=e=>staff.query("insert into public.assegnazioni_istruttori(edizione_id,persona_id,ruolo) values($1,$2,'responsabile')",[e,director]);
 const enroll=e=>val(staff,"insert into public.iscrizioni_corsi(edizione_id,persona_id,stato) values($1,$2,'iscritto') returning id",[e,student]);
 const pool=await val(staff,"insert into public.piscine(nome) values($1) returning id",['QA '+randomUUID()]);
 const lane=await val(staff,'insert into public.corsie(piscina_id,numero) values($1,1) returning id',[pool]);
 const lesson=(e,offset,withLane=false,c=staff)=>val(c,"select public.crea_lezione_guidata($1,$2,now()+$3::int*interval '1 day',now()+$3::int*interval '1 day'+interval '1 hour',$4,$5::uuid[],null,null)",[e,'QA '+randomUUID(),offset,withLane?pool:null,withLane?[lane]:[]]);
 const cancel=(c,e)=>c.query("update public.edizioni_corsi set stato='annullato' where id=$1 returning id",[e]);
 const state=e=>val(root,'select stato from public.edizioni_corsi where id=$1',[e]);
 const snapshot=e=>val(root,"select jsonb_build_object('edition',(select to_jsonb(x) from public.edizioni_corsi x where id=$1),'lessons',(select jsonb_agg(to_jsonb(l) order by l.id) from public.lezioni l where edizione_id=$1),'bookings',(select jsonb_agg(to_jsonb(b) order by b.id) from public.prenotazioni_corsie b join public.lezioni l on l.id=b.lezione_id where l.edizione_id=$1),'enrollments',(select jsonb_agg(to_jsonb(i) order by i.id) from public.iscrizioni_corsi i where edizione_id=$1),'charges',(select jsonb_agg(to_jsonb(a) order by a.id) from public.addebiti_corsi a join public.iscrizioni_corsi i on i.id=a.iscrizione_id where i.edizione_id=$1),'notifications',(select jsonb_agg(to_jsonb(n) order by n.id) from public.notifiche n where riferimento=$1::text||':corso_annullato'))",[e]);
 const e=await edition();await assign(e);const enrollment=await enroll(e);await val(requester,'select public.richiedi_iscrizione_corso($1,$2)',[e,pending]);
 const past=await lesson(e,-2),future1=await lesson(e,1,true),future2=await lesson(e,2,true);
 await staff.query("insert into public.presenze(lezione_id,persona_id,presente) values($1,$2,true)",[past,student]);
 await staff.query("insert into public.addebiti_corsi(iscrizione_id,importo_dovuto) values($1,50) on conflict do nothing",[enrollment]);
 const before=await snapshot(e);
 for(const c of [member,requester,instructor,otherClient]){try{assert.equal((await cancel(c,e)).rowCount,0);}catch(err){assert.equal(err.code,'42501');}}
 assert.deepEqual(await snapshot(e),before);
 await cancel(staff,e);const after=await snapshot(e);
 assert.equal(after.edition.stato,'annullato');assert.equal(after.lessons.filter(l=>l.annullata_il).length,2);
 assert.equal(after.lessons.find(l=>l.id===past).annullata_il,null);
 assert.ok(after.bookings.every(b=>b.stato==='annullata'));
 assert.deepEqual(after.enrollments,before.enrollments);assert.deepEqual(after.charges,before.charges);
 assert.equal(await val(root,'select count(*)::int from public.presenze where lezione_id=$1',[past]),1);
 assert.deepEqual(after.notifications.map(n=>n.utente_id).sort(),[studentId,pendingId,instructorId].sort());
 await cancel(staff,e);assert.deepEqual(await snapshot(e),after);
 await assert.rejects(lesson(e,3),/Edizione non disponibile/);
 await assert.rejects(staff.query("insert into public.lezioni(edizione_id,titolo,inizio,fine) values($1,'QA direct',now()+interval '3 days',now()+interval '3 days 1 hour')",[e]),{code:'P3801'});
 await assert.rejects(staff.query("update public.prenotazioni_corsie set stato='confermata' where lezione_id=$1",[future1]),{code:'P3801'});
 await assert.rejects(staff.query("insert into public.addebiti_corsi(iscrizione_id,importo_dovuto) values($1,1)",[enrollment]),{code:'P3801'});
 console.log('PASS cancellation, RLS roles, retained history, bookings, charges, notifications and repeat');
 const blocked=await edition();await enroll(blocked);const blockedLesson=await lesson(blocked,4,true);await lesson(blocked,5,true);
 await staff.query("insert into public.presenze(lezione_id,persona_id,presente) values($1,$2,true)",[blockedLesson,student]);
 const unchanged=await snapshot(blocked);await assert.rejects(cancel(staff,blocked),{code:'P3802'});assert.deepEqual(await snapshot(blocked),unchanged);
 console.log('PASS conflict rolls back entire course');
 const race=await edition();await lesson(race,6);await staff.query('begin');
 let result;try{await cancel(staff,race);result=lesson(race,7,false,competitor).then(()=>null,err=>err);await new Promise(r=>setTimeout(r,150));await staff.query('commit');}catch(err){await staff.query('rollback');if(result)await result;throw err;}
 assert.match((await result)?.message??'',/Edizione non disponibile/);assert.equal(await state(race),'annullato');
 assert.equal(await val(root,'select count(*)::int from public.lezioni where edizione_id=$1 and annullata_il is null',[race]),0);
 console.log('PASS cancellation vs concurrent creation');
 // Instructor RPC: missing-file metadata cannot count as a valid certificate.
 assert.equal(await val(instructor,'select certificato_valido from public.allievi_del_mio_corso() where edizione_id=$1 and persona_id=$2',[e,student]),false);
 assert.equal(await val(otherClient,'select count(*)::int from public.allievi_del_mio_corso() where edizione_id=$1',[e]),0);
 assert.equal(await val(root,"select has_function_privilege('authenticated','sesto_continuity_private.cont003_notify_edition()','EXECUTE')"),false);
 console.log('PASS instructor minimal boolean, unrelated account denied, private notification function inaccessible');
 }finally{await Promise.allSettled(clients.map(c=>c.end()));}})().catch(e=>{console.error(e);process.exitCode=1;});
