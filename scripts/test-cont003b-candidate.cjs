// Focused isolated SQL candidate smoke and race gate. Never use hosted DB.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Client}=require('pg');
const {createClient}=require('@supabase/supabase-js');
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
 const snapshot=e=>val(root,"select jsonb_build_object('edition',(select to_jsonb(x) from public.edizioni_corsi x where id=$1),'lessons',(select jsonb_agg(to_jsonb(l) order by l.id) from public.lezioni l where edizione_id=$1),'bookings',(select jsonb_agg(to_jsonb(b) order by b.id) from public.prenotazioni_corsie b join public.lezioni l on l.id=b.lezione_id where l.edizione_id=$1),'enrollments',(select jsonb_agg(to_jsonb(i) order by i.id) from public.iscrizioni_corsi i where edizione_id=$1),'charges',(select jsonb_agg(to_jsonb(a) order by a.id) from public.addebiti_corsi a join public.iscrizioni_corsi i on i.id=a.iscrizione_id where i.edizione_id=$1),'notifications',(select jsonb_agg(to_jsonb(n) order by n.id) from public.notifiche n where left(riferimento,length($1::text||':corso_annullato:'))=$1::text||':corso_annullato:'))",[e]);
 const e=await edition();await assign(e);const enrollment=await enroll(e);await val(requester,'select public.richiedi_iscrizione_corso($1,$2)',[e,pending]);
 const past=await lesson(e,-2),future1=await lesson(e,1,true),future2=await lesson(e,2,true);
 await staff.query("insert into public.presenze(lezione_id,persona_id,presente) values($1,$2,true)",[past,student]);
 await staff.query("insert into public.addebiti_corsi(iscrizione_id,importo_dovuto) values($1,50) on conflict do nothing",[enrollment]);
 const chargeId=await val(root,'select id from public.addebiti_corsi where iscrizione_id=$1',[enrollment]);
 const pay=(c,charge,amount)=>val(c,"select public.registra_pagamento_guidato($1,null,$2,$3,current_date,'contanti',null,null,$4)",[student,charge,amount,randomUUID()]);
 const paymentId=await pay(staff,chargeId,15);
 const accountSnapshot=async charge=>val(root,"select jsonb_build_object('balance',(select to_jsonb(s) from public.saldi_corsi s where id=$1),'payments',(select jsonb_agg(to_jsonb(p) order by p.id) from public.pagamenti p where addebito_corso_id=$1),'movements',(select jsonb_agg(to_jsonb(m) order by m.id) from public.movimenti_economici m join public.pagamenti p on p.id=m.pagamento_id where p.addebito_corso_id=$1))",[charge]);
 const financialBefore=await accountSnapshot(chargeId);
 assert.ok(financialBefore.payments.some(p=>p.id===paymentId));
 assert.equal(financialBefore.movements.length,1);
 const before=await snapshot(e);
 for(const c of [member,requester,instructor,otherClient]){try{assert.equal((await cancel(c,e)).rowCount,0);}catch(err){assert.equal(err.code,'42501');}}
 assert.deepEqual(await snapshot(e),before);
 await cancel(staff,e);const after=await snapshot(e);
 assert.equal(after.edition.stato,'annullato');assert.equal(after.lessons.filter(l=>l.annullata_il).length,2);
 assert.equal(after.lessons.find(l=>l.id===past).annullata_il,null);
 assert.ok(after.bookings.every(b=>b.stato==='annullata'));
 assert.deepEqual(after.enrollments,before.enrollments);assert.deepEqual(after.charges,before.charges);assert.deepEqual(await accountSnapshot(chargeId),financialBefore);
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
 // Use observed server locks, not sleeps, to establish transaction order.
 const waitBlocked=async(c,holder)=>{
  for(let i=0;i<120;i++){if(await val(root,'select $1::int=any(pg_blocking_pids($2::int))',[holder.processID,c.processID]))return;await new Promise(r=>setTimeout(r,25));}
  throw Error('Expected concurrent lock not observed');
 };
 async function ordered(first,firstAction,second,secondAction){
  let pendingResult;
  await first.query('begin');
  try{const firstValue=await firstAction();pendingResult=secondAction().then(value=>({value}),error=>({error}));await waitBlocked(second,first);await first.query('commit');return {firstValue,...await pendingResult};}
  catch(error){await first.query('rollback');if(pendingResult)await pendingResult;throw error;}
 }
 const reverse=await edition();const reverseOrder=await ordered(staff,()=>lesson(reverse,8,false,staff),competitor,()=>cancel(competitor,reverse));
 assert.ifError(reverseOrder.error);assert.equal(await state(reverse),'annullato');assert.equal(await val(root,'select annullata_il is not null from public.lezioni where id=$1',[reverseOrder.firstValue]),true);
 console.log('PASS creation before cancellation');
 const record=(c,l)=>c.query("insert into public.presenze(lezione_id,persona_id,presente) values($1,$2,true)",[l,student]);
 const presenceFirst=await edition();await enroll(presenceFirst);const pf=await lesson(presenceFirst,9);
 const pr1=await ordered(staff,()=>record(staff,pf),competitor,()=>cancel(competitor,presenceFirst));
 assert.equal(pr1.error?.code,'P3802');assert.equal(await state(presenceFirst),'attivo');assert.equal(await val(root,'select count(*)::int from public.presenze where lezione_id=$1',[pf]),1);
 const cancelFirst=await edition();await enroll(cancelFirst);const cf=await lesson(cancelFirst,10);
 const pr2=await ordered(staff,()=>cancel(staff,cancelFirst),competitor,()=>record(competitor,cf));
 assert.equal(pr2.error?.code,'P3506');assert.equal(await state(cancelFirst),'annullato');assert.equal(await val(root,'select count(*)::int from public.presenze where lezione_id=$1',[cf]),0);
 console.log('PASS both serial orders: attendance and cancellation');
 const charge=(c,id)=>val(c,'insert into public.addebiti_corsi(iscrizione_id,importo_dovuto) values($1,50) returning id',[id]);
 const chargeFirst=await edition(),en1=await enroll(chargeFirst);
 const ch1=await ordered(staff,()=>charge(staff,en1),competitor,()=>cancel(competitor,chargeFirst));
 assert.ifError(ch1.error);assert.equal(await state(chargeFirst),'annullato');assert.equal(await val(root,'select importo_dovuto::int from public.addebiti_corsi where id=$1',[ch1.firstValue]),50);
 const noCharge=await edition(),en2=await enroll(noCharge);
 const ch2=await ordered(staff,()=>cancel(staff,noCharge),competitor,()=>charge(competitor,en2));
 assert.equal(ch2.error?.code,'P3801');assert.equal(await val(root,'select count(*)::int from public.addebiti_corsi where iscrizione_id=$1',[en2]),0);
 console.log('PASS both serial orders: charge and cancellation');
 // Pending request first, then cancellation; cancellation first must reject the new request.
 const request=(c,e)=>val(c,'select public.richiedi_iscrizione_corso($1,$2)',[e,pending]);
 const requestFirst=await edition();
 const rq1=await ordered(requester,()=>request(requester,requestFirst),staff,()=>cancel(staff,requestFirst));
 assert.ifError(rq1.error);assert.equal(await state(requestFirst),'annullato');
 assert.equal(await val(root,'select stato from public.iscrizioni_corsi where id=$1',[rq1.firstValue]),'in_attesa');
 const requestAfter=await edition();
 const rq2=await ordered(staff,()=>cancel(staff,requestAfter),requester,()=>request(requester,requestAfter));
 assert.ok(rq2.error);assert.equal(await val(root,'select count(*)::int from public.iscrizioni_corsi where edizione_id=$1',[requestAfter]),0);
 // Confirm a pending request for a member with a valid card.
 const reqStudent=async e=>val(member,'select public.richiedi_iscrizione_corso($1,$2)',[e,student]);
 const confirm=(c,id)=>c.query("update public.iscrizioni_corsi set stato='iscritto' where id=$1",[id]);
 const confirmFirst=await edition(),req1=await reqStudent(confirmFirst);
 const cn1=await ordered(staff,()=>confirm(staff,req1),competitor,()=>cancel(competitor,confirmFirst));
 assert.ifError(cn1.error);assert.equal(await val(root,'select stato from public.iscrizioni_corsi where id=$1',[req1]),'iscritto');
 const confirmAfter=await edition(),req2=await reqStudent(confirmAfter);
 const cn2=await ordered(staff,()=>cancel(staff,confirmAfter),competitor,()=>confirm(competitor,req2));
 assert.equal(cn2.error?.code,'P3413');assert.equal(await val(root,'select stato from public.iscrizioni_corsi where id=$1',[req2]),'in_attesa');
 console.log('PASS both serial orders: requests and confirmations vs cancellation');
 // Equipment is an actual delivery, not a calendar reservation. Preserve custody until return.
 const equipment=()=>val(staff,"insert into public.attrezzature(codice,categoria) values($1,'QA') returning id",['QA-'+randomUUID()]);
 const delivery=(c,item,e)=>val(c,"insert into public.assegnazioni_attrezzature(attrezzatura_id,edizione_id,assegnata_il) values($1,$2,(now() at time zone 'Europe/Rome')::date) returning id",[item,e]);
 const loanCourse=await edition(),gear=await equipment();
 const eq1=await ordered(staff,()=>delivery(staff,gear,loanCourse),competitor,()=>cancel(competitor,loanCourse));
 assert.ifError(eq1.error);assert.equal(await val(root,'select restituita_il from public.assegnazioni_attrezzature where id=$1',[eq1.firstValue]),null);
 assert.equal(await val(root,'select stato from public.attrezzature where id=$1',[gear]),'assegnata');
 await staff.query("update public.assegnazioni_attrezzature set restituita_il=(now() at time zone 'Europe/Rome')::date where id=$1",[eq1.firstValue]);
 assert.equal(await val(root,'select stato from public.attrezzature where id=$1',[gear]),'disponibile');
 const noLoan=await edition(),gear2=await equipment();
 const eq2=await ordered(staff,()=>cancel(staff,noLoan),competitor,()=>delivery(competitor,gear2,noLoan));
 assert.equal(eq2.error?.code,'P3803');assert.equal(await val(root,'select stato from public.attrezzature where id=$1',[gear2]),'disponibile');
 assert.equal(await val(root,'select count(*)::int from public.assegnazioni_attrezzature where attrezzatura_id=$1',[gear2]),0);
 console.log('PASS equipment custody retained until physical return and concurrent new delivery rejected');
 // Direct new lane booking competes with cancellation.
 const bookingCourse=await edition(),bookLesson=await lesson(bookingCourse,14,true);
 const lane2=await val(staff,'insert into public.corsie(piscina_id,numero) values($1,2) returning id',[pool]);
 const book=(c,l)=>c.query("insert into public.prenotazioni_corsie(lezione_id,corsia_id,inizio,fine,stato) select id,$2,inizio,fine,'confermata' from public.lezioni where id=$1",[l,lane2]);
 const bk1=await ordered(staff,()=>book(staff,bookLesson),competitor,()=>cancel(competitor,bookingCourse));
 assert.ifError(bk1.error);assert.equal(await val(root,"select count(*)::int from public.prenotazioni_corsie where lezione_id=$1 and stato='confermata'",[bookLesson]),0);
 const bookingAfter=await edition(),bl2=await lesson(bookingAfter,15,true);
 const bk2=await ordered(staff,()=>cancel(staff,bookingAfter),competitor,()=>book(competitor,bl2));
 assert.ok(bk2.error);assert.equal(await val(root,"select count(*)::int from public.prenotazioni_corsie where lezione_id=$1 and stato='confermata'",[bl2]),0);
 console.log('PASS both serial orders: new lane booking vs cancellation');
 const modify=(c,l,offset)=>c.query("select public.modifica_lezione_e_corsie($1,'QA moved',now()+$2::int*interval '1 day',now()+$2::int*interval '1 day'+interval '1 hour',$3,array[$4]::uuid[],null,null,null)",[l,offset,pool,lane2]);
 const moved=await edition(),ml=await lesson(moved,16,true);
 const mv1=await ordered(staff,()=>modify(staff,ml,17),competitor,()=>cancel(competitor,moved));
 assert.ifError(mv1.error);assert.equal(await val(root,'select annullata_il is not null from public.lezioni where id=$1',[ml]),true);
 assert.equal(await val(root,"select count(*)::int from public.prenotazioni_corsie where lezione_id=$1 and stato='confermata'",[ml]),0);
 const moveAfter=await edition(),ml2=await lesson(moveAfter,18,true);
 const mv2=await ordered(staff,()=>cancel(staff,moveAfter),competitor,()=>modify(competitor,ml2,19));
 assert.ok(mv2.error);assert.equal(await val(root,'select annullata_il is not null from public.lezioni where id=$1',[ml2]),true);
 console.log('PASS both serial orders: rescheduling vs cancellation');
 // Functional preview is read only; stale confirmation must not cause any effect.
 const preview=(c,e)=>val(c,'select public.anteprima_annullamento_corso($1)',[e]);
 const guided=(c,e,token)=>val(c,'select public.annulla_corso_guidato($1,$2)',[e,token]);
 const guide=await edition(),gl=await lesson(guide,20,true),pr=await preview(staff,guide);
 assert.equal(pr.lezioni,1);assert.equal(pr.corsie,1);assert.equal(pr.conflitti,0);
 for(const c of [member,requester,instructor,otherClient]){
  await assert.rejects(preview(c,guide),{code:'42501'});
  await assert.rejects(guided(c,guide,pr.token),{code:'42501'});
 }
 await lesson(guide,21,true);
 const preStale=await snapshot(guide);await assert.rejects(guided(staff,guide,pr.token),{code:'P3804'});assert.deepEqual(await snapshot(guide),preStale);
 const freshPreview=await preview(staff,guide);assert.equal(freshPreview.lezioni,2);assert.equal(await guided(staff,guide,freshPreview.token),guide);
 assert.equal(await state(guide),'annullato');await assert.rejects(guided(staff,guide,freshPreview.token),{code:'P3804'});
 const conflictPreview=await preview(staff,blocked);assert.equal(conflictPreview.conflitti,1);await assert.rejects(guided(staff,blocked,conflictPreview.token),{code:'P3802'});
 console.log('PASS guided preview, stale token, permission, conflict and duplicate confirmation');
 // A new cancellation after deliberate reopening is not a double-click.
 const reopen=await edition();await assign(reopen);await enroll(reopen);
 const oldLesson=await lesson(reopen,11);await cancel(staff,reopen);const oldSnapshot=await snapshot(reopen);
 await staff.query("update public.edizioni_corsi set stato='attivo' where id=$1",[reopen]);
 assert.equal(await val(root,'select annullata_il is not null from public.lezioni where id=$1',[oldLesson]),true);
 await lesson(reopen,12);await cancel(staff,reopen);const secondSnapshot=await snapshot(reopen);
 assert.equal(secondSnapshot.notifications.length,oldSnapshot.notifications.length*2);
 assert.equal(new Set(secondSnapshot.notifications.map(n=>n.riferimento)).size,2);
 await cancel(staff,reopen);assert.deepEqual(await snapshot(reopen),secondSnapshot);
 console.log('PASS reopening preserves cancellation history; second real cancellation notifies once per account');
 // Forced rollback after all cancellation side effects, including lesson notifications.
 const forced=await edition();await assign(forced);await enroll(forced);await lesson(forced,13,true);const forcedBefore=await snapshot(forced);
 const allNotices=()=>val(root,"select jsonb_agg(to_jsonb(n) order by n.id) from public.notifiche n where utente_id=any($1::uuid[])",[users]);
 const noticeBefore=await allNotices();
 await staff.query('begin');try{await cancel(staff,forced);await assert.rejects(staff.query('select 1/0'),{code:'22012'});}finally{await staff.query('rollback');}
 assert.deepEqual(await snapshot(forced),forcedBefore);assert.deepEqual(await allNotices(),noticeBefore);
 console.log('PASS explicit transaction rollback restores state and all notifications');
 // Instructor RPC: missing-file metadata cannot count as a valid certificate.
 assert.equal(await val(instructor,'select certificato_valido from public.allievi_del_mio_corso() where edizione_id=$1 and persona_id=$2',[e,student]),false);
 assert.equal(await val(otherClient,'select count(*)::int from public.allievi_del_mio_corso() where edizione_id=$1',[e]),0);
 assert.equal(await val(root,"select has_function_privilege('authenticated','sesto_continuity_private.cont003_notify_edition()','EXECUTE')"),false);
 const storageUrl=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL||'http://invalid');
 assert.ok(['localhost','127.0.0.1'].includes(storageUrl.hostname)&&storageUrl.port==='54321');
 assert.ok(process.env.SUPABASE_SERVICE_ROLE_KEY);
 const storage=createClient(storageUrl.href,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}}).storage.from('sesto-documenti');
 const medical=async(doc,created,expiry,esito)=>{
  const id=randomUUID();let docId=null;
  if(doc){docId=randomUUID();const path=studentId+'/certificati/'+docId+'.pdf';const bytes=Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF');const uploaded=await storage.upload(path,bytes,{contentType:'application/pdf'});assert.ifError(uploaded.error);await root.query("insert into public.documenti(id,nome,categoria,ambito,visibilita,utente_id,persona_id,percorso_storage,mime,dimensione_bytes,caricato_da) values($1,'QA certificato','Certificato medico','personale','proprietario',$2,$3,$4,'application/pdf',$5,$2)",[docId,studentId,student,path,bytes.length]);}
  await root.query("insert into public.certificati_medici(id,persona_id,documento_id,rilasciato_il,scade_il,creato_il) values($1,$2,$3,current_date-90,current_date+$4::int,now()+$5::int*interval '1 second')",[id,student,docId,expiry,created]);
  if(esito)await root.query("update public.certificati_medici set esito_verifica=$2 where id=$1",[id,esito]);
  return id;
 };
 const medicalValue=()=>val(instructor,'select certificato_valido from public.allievi_del_mio_corso() where edizione_id=$1 and persona_id=$2',[e,student]);
 await medical(true,-10,90,'valido');assert.equal(await medicalValue(),true);
 await medical(false,-5,90,null);assert.equal(await medicalValue(),true,'empty metadata must not mask actual document');
 const current=await medical(true,0,90,null);assert.equal(await medicalValue(),false,'pending newest document masks old verified document');
 await root.query("update public.certificati_medici set esito_verifica='non_valido' where id=$1",[current]);assert.equal(await medicalValue(),false);
 await root.query("update public.certificati_medici set esito_verifica='valido' where id=$1",[current]);assert.equal(await medicalValue(),true);
 await medical(true,5,-1,'valido');assert.equal(await medicalValue(),false,'expired latest document');
 assert.equal(await val(otherClient,'select count(*)::int from public.allievi_del_mio_corso() where edizione_id=$1',[e]),0);
 assert.equal(await val(instructor,'select count(*)::int from public.certificati_medici where persona_id=$1',[student]),0);
 console.log('PASS latest medical document: valid, missing metadata, pending, rejected, reverified, expired; no medical row disclosure');
 console.log('PASS instructor minimal boolean, unrelated account denied, private notification function inaccessible');
 }finally{await Promise.allSettled(clients.map(c=>c.end()));}})().catch(e=>{console.error(e);process.exitCode=1;});
