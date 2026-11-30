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
 const request=await ok(member.api.rpc('richiedi_iscrizione_corso',{p_edizione:edition.id,p_persona:member.person}));
 await denied(member.api.from('iscrizioni_corsi').update({riserva_autorizzata_il:new Date().toISOString()}).eq('id',request).select('id'));
 const before=await ok(staff.api.from('iscrizioni_corsi').select('iscritta_il').eq('id',request).single());
 const reserved=await ok(staff.api.from('iscrizioni_corsi').update({riserva_autorizzata_il:'2000-01-01T00:00:00Z'}).eq('id',request).select('id,iscritta_il,riserva_autorizzata_il,stato').single());
 assert.equal(reserved.iscritta_il,before.iscritta_il);assert.equal(reserved.stato,'in_attesa');assert.ok(reserved.riserva_autorizzata_il>='2026');
 await denied(staff.api.from('iscrizioni_corsi').insert({edizione_id:edition.id,persona_id:member.person,stato:'in_attesa',riserva_autorizzata_il:new Date().toISOString()}).select('id'));
 await denied(staff.api.from('iscrizioni_corsi').update({stato:'iscritto'}).eq('id',request).select('id'));
 await denied(staff.api.from('iscrizioni_corsi').update({riserva_autorizzata_il:null}).eq('id',request).select('id'));
 await denied(staff.api.from('iscrizioni_corsi').update({riserva_abilitata_il:new Date().toISOString()}).eq('id',request).select('id'));
 const issuerRow={ambito_numero:'globale',numero_obbligatorio:true,numero_case_sensitive:false,regola_scadenza:'manuale'};
 const existing=await ok(admin.api.from('enti_tesseramento_p321').select('id,nome').eq('nome','FIPSAS').maybeSingle());
 const issuer=existing??await ok(admin.api.from('enti_tesseramento_p321').insert({...issuerRow,nome:'FIPSAS'}).select('id,nome').single());
 const wrong=await ok(admin.api.from('enti_tesseramento_p321').insert({...issuerRow,nome:'QA altro '+randomUUID()}).select('id,nome').single());
 // Età e certificato seguenti sono parametri sintetici per il test, non regole federali reali.
 const rules={edizione_id:edition.id,ente_id:issuer.id,eta_minima:14,certificato_richiesto:false,brevetti_ammessi:[],fonte:'Fixture sintetica, non normativa'};
 await denied(staff.api.from('regole_riserva_corso').insert(rules).select('edizione_id'));
 await denied(admin.api.from('regole_riserva_corso').insert({...rules,ente_id:wrong.id}).select('edizione_id'));
 await ok(admin.api.from('regole_riserva_corso').insert(rules));
 const proof={iscrizione_id:request,tutore_verificato:false,requisiti_specifici_verificati:true};
 await denied(member.api.from('verifiche_riserva_corso').insert(proof).select('iscrizione_id'));
 await root.query("insert into public.provenienza_accettazioni_storiche(persona_id,statuto_accettato,informativa_ricevuta,fonte,verifica_documentale) values($1,true,true,'QA sintetica',true)",[member.person]);
 await ok(staff.api.from('verifiche_riserva_corso').insert(proof));
 const status=async api=>(await ok(api.from('gest_idoneita_riserva').select('esito').eq('id',request).single())).esito;
 assert.equal((await status(member.api)).stato,'con_riserva');
 assert.ok((await status(staff.api)).blocchi.includes('tesseramento'));
 assert.deepEqual((await status(teacher.api)).blocchi,[]);
 await denied(member.api.from('approvazioni_didattiche_riserva').insert({iscrizione_id:request,ingresso_tardivo:true}).select('iscrizione_id'));
 await denied(staff.api.from('approvazioni_didattiche_riserva').insert({iscrizione_id:request,ingresso_tardivo:true}).select('iscrizione_id'));
 await denied(teacher.api.from('approvazioni_didattiche_riserva').insert({iscrizione_id:request,esito_finale:true}).select('iscrizione_id'));
 const debt=await ok(staff.api.from('addebiti_corsi').insert({iscrizione_id:request,importo_dovuto:100}).select('id').single());
 await denied(member.api.rpc('genera_promemoria_riserve'));await denied(guest.rpc('genera_promemoria_riserve'));
 await ok(db.rpc('genera_promemoria_riserve'));await ok(db.rpc('genera_promemoria_riserve'));
 assert.equal(await scalar("select count(*)::int from public.notifiche where utente_id=$1 and tipo='riserva_corso' and riferimento like $2",[member.user,request+':riserva:%']),1);
 const register=async e=>ok(staff.api.rpc('registra_tesseramenti_p321',{p_ente:e.id,p_righe:[{richiesta_id:randomUUID(),adesione_id:adhesion,numero:randomUUID(),emessa:today,scade:end,stato:'attiva',note:null}]}));
 await register(wrong);assert.equal((await status(member.api)).stato,'con_riserva');
 const [cardId]=await register(issuer);
 assert.equal((await status(member.api)).stato,'idonea');
 assert.equal(await scalar("select stato from public.iscrizioni_corsi where id=$1",[request]),'iscritto');
 assert.equal(await scalar("select count(*)::int from public.iscrizioni_corsi where id=$1 and riserva_abilitata_il is not null",[request]),1);
 assert.equal(Number(await scalar("select importo_dovuto from public.addebiti_corsi where id=$1",[debt.id])),100);
 await ok(db.rpc('genera_promemoria_riserve'));
 assert.equal(await scalar("select count(*)::int from public.notifiche where utente_id=$1 and tipo='riserva_corso' and riferimento like $2",[member.user,request+':riserva:%']),1);
 const lesson=await scalar("insert into public.lezioni(edizione_id,titolo,inizio,fine) values($1,'QA futura',($2::date+time '12:00') AT TIME ZONE 'Europe/Rome',($2::date+time '13:00') AT TIME ZONE 'Europe/Rome') returning id",[edition.id,start]);
 await denied(teacher.api.from('presenze').insert({lezione_id:lesson,persona_id:member.person,presente:true}).select('id'));
 // Gate CAS integrato: una scrittura concorrente non supera il controllo di idoneità.
 const emptySnapshot={id:null,presente:null,nota_didattica:null};
 const cas=(client,attesa,presente,nota,change=true)=>client.rpc('salva_presenze_confrontate',{p_lezione:lesson,p_righe:[{persona_id:member.person,attesa,presente,modifica_nota:change,nota_didattica:nota}]});
 await denied(cas(member.api,emptySnapshot,false,'QA'));
 await denied(cas(teacher.api,emptySnapshot,true,'QA'));
 await ok(cas(teacher.api,emptySnapshot,false,'QA iniziale'));
 const saved=await ok(staff.api.from('presenze').select('id,presente,nota_didattica').eq('lezione_id',lesson).eq('persona_id',member.person).single());
 await ok(cas(staff.api,saved,false,'QA aggiornata'));
 await denied(cas(teacher.api,saved,false,'QA obsoleta'));
 assert.equal((await ok(staff.api.from('presenze').select('nota_didattica').eq('id',saved.id).single())).nota_didattica,'QA aggiornata');
 await denied(cas(teacher.api,{...saved,nota_didattica:'QA aggiornata'},true,'QA'));
 console.log('PASS CAS: concorrenza, ACL e blocco presenza non idonea');

 await denied(staff.api.from('brevetti_allievi').insert({edizione_id:edition.id,persona_id:member.person,titolo:'QA brevetto',origine:'interno',ottenuto_il:today}).select('id'));
 await root.query("update public.tesseramenti set stato='sospesa' where id=$1",[cardId]);
 assert.equal((await status(member.api)).stato,'sospesa');
 assert.equal(await scalar("select stato from public.iscrizioni_corsi where id=$1",[request]),'iscritto');
 const countEvent=(id,prefix,user=member.user)=>scalar("select count(*)::int from public.notifiche where utente_id=$1 and tipo='riserva_corso' and riferimento like $2",[user,id+':'+prefix+':%']);
 await ok(db.rpc('genera_promemoria_riserve'));await ok(db.rpc('genera_promemoria_riserve'));
 assert.equal(await countEvent(request,'sospensione'),1);
 await root.query("update public.tesseramenti set stato='attiva' where id=$1",[cardId]);
 assert.equal((await status(member.api)).stato,'idonea');
 await ok(db.rpc('genera_promemoria_riserve'));await ok(db.rpc('genera_promemoria_riserve'));
 assert.equal(await countEvent(request,'ripristino'),1);
 await root.query("update public.tesseramenti set stato='sospesa' where id=$1",[cardId]);
 await ok(db.rpc('genera_promemoria_riserve'));
 assert.equal(await countEvent(request,'sospensione'),2);
 await root.query("update public.tesseramenti set stato='attiva' where id=$1",[cardId]);
 await ok(db.rpc('genera_promemoria_riserve'));
 assert.equal(await countEvent(request,'ripristino'),2);
 // Prenotazione amministrativa senza adesione: solo staff, senza mutare l'anagrafica.
 const outsider=randomUUID();
 await root.query("insert into public.persone(id,nome,cognome,data_nascita) values($1,'QA','Prenotazione senza adesione','1990-01-01')",[outsider]);
 const bookingRow={edizione_id:edition.id,persona_id:outsider,stato:'in_attesa',riserva_autorizzata_il:new Date().toISOString()};
 await denied(member.api.from('iscrizioni_corsi').insert(bookingRow).select('id'));
 const booking=await ok(staff.api.from('iscrizioni_corsi').insert(bookingRow).select('id').single());
 assert.equal(await scalar("select count(*)::int from public.adesioni where persona_id=$1",[outsider]),0);
 await denied(staff.api.from('iscrizioni_corsi').insert(bookingRow).select('id'));
 await denied(staff.api.from('iscrizioni_corsi').update({stato:'iscritto'}).eq('id',booking.id).select('id'));
 assert.ok((await ok(staff.api.from('gest_idoneita_riserva').select('esito').eq('id',booking.id).single())).esito.blocchi.includes('adesione'));
 console.log('PASS prenotazione senza adesione: anagrafica preservata, ACL, assenza duplicati, frequenza bloccata');
 // Stesso gate per conferma ordinaria, richiesta già presente e tentativi di bypass.
 const newEdition=async(fine=end)=>ok(admin.api.from('edizioni_corsi').insert({corso_id:catalog,stagione_id:season,nome:'QA ordinaria '+randomUUID(),inizio:start,fine,direttore_id:teacher.person,stato:'programmato'}).select('id').single());
 const normal=await newEdition(),args={p_edizione:normal.id,p_persona:member.person,p_requisiti_specifici:true,p_tutore:false};
 await denied(staff.api.from('iscrizioni_corsi').insert({edizione_id:normal.id,persona_id:member.person,stato:'iscritto'}).select('id'));
 await denied(staff.api.rpc('iscrivi_con_contatto',{p_edizione:normal.id,p_persona:member.person,p_nome:'',p_telefono:'',p_richiesta:false}));
 await denied(member.api.rpc('iscrivi_ordinaria_verificata',args));
 await denied(staff.api.rpc('iscrivi_ordinaria_verificata',args)); // regole assenti: rollback
 assert.equal(await scalar("select count(*)::int from public.iscrizioni_corsi where edizione_id=$1 and persona_id=$2",[normal.id,member.person]),0);
 await ok(admin.api.from('regole_riserva_corso').insert({...rules,edizione_id:normal.id}));
 await denied(staff.api.rpc('iscrivi_ordinaria_verificata',{...args,p_requisiti_specifici:false}));
 const normalId=await ok(staff.api.rpc('iscrivi_ordinaria_verificata',args));
 assert.equal(await scalar("select stato from public.iscrizioni_corsi where id=$1",[normalId]),'iscritto');
 assert.equal(await scalar("select modalita_ordinaria_verificata from public.iscrizioni_corsi where id=$1",[normalId]),true);
 assert.equal((await ok(member.api.from('gest_idoneita_riserva').select('esito').eq('id',normalId).single())).esito.modalita,'ordinaria');
 await denied(staff.api.from('iscrizioni_corsi').update({modalita_ordinaria_verificata:false}).eq('id',normalId).select('id'));
 await denied(staff.api.rpc('iscrivi_ordinaria_verificata',args));
 const pendingEdition=await newEdition();
 const pending=await ok(member.api.rpc('richiedi_iscrizione_corso',{p_edizione:pendingEdition.id,p_persona:member.person}));
 const originalDate=await scalar("select iscritta_il::text from public.iscrizioni_corsi where id=$1",[pending]);
 await denied(staff.api.from('iscrizioni_corsi').update({stato:'iscritto'}).eq('id',pending).select('id'));
 await denied(staff.api.rpc('iscrivi_ordinaria_verificata',{...args,p_edizione:pendingEdition.id,p_iscrizione:pending}));
 assert.equal(await scalar("select stato from public.iscrizioni_corsi where id=$1",[pending]),'in_attesa');
 assert.equal(await scalar("select riserva_autorizzata_il from public.iscrizioni_corsi where id=$1",[pending]),null);
 await ok(admin.api.from('regole_riserva_corso').insert({...rules,edizione_id:pendingEdition.id}));
 assert.equal(await ok(staff.api.rpc('iscrivi_ordinaria_verificata',{...args,p_edizione:pendingEdition.id,p_iscrizione:pending})),pending);
 assert.equal(await scalar("select iscritta_il::text from public.iscrizioni_corsi where id=$1",[pending]),originalDate);
 assert.equal(await scalar("select modalita_ordinaria_verificata from public.iscrizioni_corsi where id=$1",[pending]),true);
 console.log('PASS ordinaria: stesso motore, rollback su prova mancante, ACL, blocco API legacy, richiesta originale preservata');
 // Simula un'iscrizione ordinaria anteriore alla migrazione, esclusivamente nel DB locale.
 const legacyEdition=await newEdition(await date(45)),legacyId=randomUUID();
 await root.query('BEGIN');
 try{
  await root.query('ALTER TABLE public.iscrizioni_corsi DISABLE TRIGGER aab_proteggi_iscrizione_riserva');
  await root.query("insert into public.iscrizioni_corsi(id,edizione_id,persona_id,stato) values($1,$2,$3,'iscritto')",[legacyId,legacyEdition.id,member.person]);
  await root.query('ALTER TABLE public.iscrizioni_corsi ENABLE TRIGGER aab_proteggi_iscrizione_riserva');
  await root.query('COMMIT');
 }catch(error){await root.query('ROLLBACK');throw error;}
 const legacyDate=await scalar("select iscritta_il::text from public.iscrizioni_corsi where id=$1",[legacyId]);
 const legacyStatus=async()=>(await ok(member.api.from('gest_idoneita_riserva').select('esito').eq('id',legacyId).single())).esito;
 assert.equal((await legacyStatus()).stato,'da_verificare');
 await denied(staff.api.from('iscrizioni_corsi').update({stato:'concluso'}).eq('id',legacyId).select('id'));
 await ok(admin.api.from('regole_riserva_corso').insert({...rules,edizione_id:legacyEdition.id}));
 await denied(member.api.from('verifiche_riserva_corso').insert({...proof,iscrizione_id:legacyId}));
 await ok(staff.api.from('verifiche_riserva_corso').insert({...proof,iscrizione_id:legacyId}));
 assert.equal((await legacyStatus()).stato,'idonea');
 assert.equal((await legacyStatus()).modalita,'ordinaria');
 assert.equal(await scalar("select iscritta_il::text from public.iscrizioni_corsi where id=$1",[legacyId]),legacyDate);
 assert.equal(await scalar("select riserva_autorizzata_il from public.iscrizioni_corsi where id=$1",[legacyId]),null);
 await root.query("update public.tesseramenti set stato='sospesa' where id=$1",[cardId]);
 assert.equal((await legacyStatus()).stato,'sospesa');
 await root.query("update public.tesseramenti set stato='attiva' where id=$1",[cardId]);
 assert.equal((await legacyStatus()).stato,'idonea');
 // Avvisi preventivi: prima alla segreteria, poi anche al corsista, senza duplicati.
 await ok(db.rpc('genera_promemoria_riserve'));await ok(db.rpc('genera_promemoria_riserve'));
 assert.equal(await countEvent(legacyId,'scadenza',staff.user),1);
 assert.equal(await countEvent(legacyId,'scadenza'),0);
 await root.query("update public.tesseramenti set scade_il=$2 where id=$1",[cardId,start]);
 await root.query("update public.impostazioni_promemoria set attivo=false where tipo='riserva_corso'");
 await ok(db.rpc('genera_promemoria_riserve'));
 assert.equal(await countEvent(legacyId,'scadenza'),0);
 await root.query("update public.impostazioni_promemoria set attivo=true where tipo='riserva_corso'");
 await ok(db.rpc('genera_promemoria_riserve'));await ok(db.rpc('genera_promemoria_riserve'));
 assert.equal(await countEvent(legacyId,'scadenza'),1);
 assert.equal(await countEvent(legacyId,'scadenza',staff.user),2);
 await root.query("update public.tesseramenti set scade_il=$2 where id=$1",[cardId,end]);
 console.log('PASS iscrizioni ordinarie preesistenti: verifica senza riscrittura, sospensione e avvisi configurabili');

 await ok(staff.api.from('iscrizioni_corsi').update({stato:'ritirato'}).eq('id',request).select('id').single());
 await ok(db.rpc('genera_promemoria_riserve'));
 assert.equal(await scalar("select stato from public.iscrizioni_corsi where id=$1",[request]),'ritirato');
 assert.equal(Number(await scalar("select importo_dovuto from public.addebiti_corsi where id=$1",[debt.id])),100);
 console.log('PASS riserva: richiesta unica, ACL, prova FIPSAS, regolarizzazione atomica, sospensione e rinnovo, incasso preservato, promemoria deduplicati, guardie presenze e brevetti');
 // Rinnovo emesso ma non ancora decorrente: nessuna seconda tessera, cron controllato.
 const current=await ok(staff.api.from('tesseramenti').select('id,revisione,numero_tessera,emessa_il,scade_il,stato').eq('id',cardId).single());
 const schedule={tessera_id:cardId,revisione_attesa:current.revisione,numero_tessera:current.numero_tessera,emessa_il:today,decorrenza_il:await date(1),scade_il:await date(60),fonte:'Riscontro sintetico QA'};
 await denied(member.api.from('rinnovi_tessere_programmati').insert(schedule).select('id'));
 await denied(staff.api.from('rinnovi_tessere_programmati').insert({...schedule,emessa_il:await date(1)}).select('id'));
 const scheduled=await ok(staff.api.from('rinnovi_tessere_programmati').insert(schedule).select('id,stato').single());
 assert.equal(scheduled.stato,'programmato');
 await denied(staff.api.from('rinnovi_tessere_programmati').insert(schedule).select('id'));
 await denied(staff.api.from('rinnovi_tessere_programmati').update({stato:'applicato'}).eq('id',scheduled.id).select('id'));
 await ok(db.rpc('genera_promemoria_riserve'));
 assert.deepEqual(await ok(staff.api.from('tesseramenti').select('id,revisione,numero_tessera,emessa_il,scade_il,stato').eq('id',cardId).single()),current);
 // Solo fixture isolata: simulazione dell'arrivo della decorrenza, senza modificare il clock del DB.
 await root.query("update public.rinnovi_tessere_programmati set decorrenza_il=$2 where id=$1",[scheduled.id,today]);
 await ok(db.rpc('genera_promemoria_riserve'));await ok(db.rpc('genera_promemoria_riserve'));
 assert.equal(await scalar("select stato from public.rinnovi_tessere_programmati where id=$1",[scheduled.id]),'applicato');
 assert.equal(await scalar("select scade_il::text from public.tesseramenti where id=$1",[cardId]),schedule.scade_il);
 assert.equal(Number(await scalar("select revisione from public.tesseramenti where id=$1",[cardId])),Number(current.revisione)+1);
 assert.equal(await scalar("select tipo from public.tesseramenti_revisioni where tessera_id=$1 and revisione=$2",[cardId,current.revisione]),'rinnovo');
 const nextSchedule={...schedule,revisione_attesa:Number(current.revisione)+1,scade_il:await date(75)};
 const stale=await ok(staff.api.from('rinnovi_tessere_programmati').insert(nextSchedule).select('id').single());
 await root.query("update public.tesseramenti set stato='sospesa' where id=$1",[cardId]);
 await root.query("update public.rinnovi_tessere_programmati set decorrenza_il=$2 where id=$1",[stale.id,today]);
 await ok(db.rpc('genera_promemoria_riserve'));
 assert.equal(await scalar("select stato from public.tesseramenti where id=$1",[cardId]),'sospesa');
 assert.equal(await scalar("select stato from public.rinnovi_tessere_programmati where id=$1",[stale.id]),'da_verificare');
 await denied(member.api.rpc('annulla_rinnovo_programmato',{p_id:stale.id}));
 await ok(staff.api.rpc('annulla_rinnovo_programmato',{p_id:stale.id}));
 assert.equal(await scalar("select stato from public.rinnovi_tessere_programmati where id=$1",[stale.id]),'annullato');
 // Tessera esterna su anagrafica già prenotata: registrazione canonica e attestazione atomica.
 const outerAdhesion=await scalar("insert into public.adesioni(persona_id,stagione_id,stato) values($1,$2,'attiva') returning id",[outsider,season]);
 await root.query("insert into public.provenienza_accettazioni_storiche(persona_id,statuto_accettato,informativa_ricevuta,fonte,verifica_documentale) values($1,true,true,'QA sintetica',true)",[outsider]);
 const extRow={richiesta_id:randomUUID(),adesione_id:outerAdhesion,numero:randomUUID(),emessa:today,scade:end,stato:'attiva',note:null};
 const extArgs={p_ente:issuer.id,p_riga:extRow,p_associazione:'ASD esterna QA',p_riferimento:'Documento federale sintetico QA'};
 await denied(member.api.rpc('registra_tessera_esterna_riserva',extArgs));
 await denied(staff.api.rpc('registra_tessera_esterna_riserva',{...extArgs,p_riferimento:''}));
 assert.equal(await scalar("select count(*)::int from public.tesseramenti where adesione_id=$1",[outerAdhesion]),0);
 const externalId=await ok(staff.api.rpc('registra_tessera_esterna_riserva',extArgs));
 assert.equal(await ok(staff.api.rpc('registra_tessera_esterna_riserva',extArgs)),externalId);
 await denied(staff.api.rpc('registra_tessera_esterna_riserva',{...extArgs,p_associazione:'Diversa'}));
 assert.equal(await scalar("select count(*)::int from public.tesseramenti where adesione_id=$1",[outerAdhesion]),1);
 assert.equal(await scalar("select count(*)::int from public.attestazioni_tessere_esterne where tessera_id=$1",[externalId]),1);
 assert.deepEqual(await ok(member.api.from('attestazioni_tessere_esterne').select('id').eq('tessera_id',externalId)),[]);
 await ok(staff.api.from('verifiche_riserva_corso').insert({...proof,iscrizione_id:booking.id}));
 assert.equal(await scalar("select stato from public.iscrizioni_corsi where id=$1",[booking.id]),'iscritto');
 console.log('PASS rinnovi futuri e tessere esterne: ACL, programmazione, applicazione idempotente, revisione, storico, attestazione atomica e regolarizzazione');


 // Browser autenticato sulle sole schermate modificate. Account e dati sintetici
 // rimangono in memoria e non vengono scritti in artefatti o nei log.
 if(process.env.QA_RESERVATION_BROWSER==='true'){
  const {chromium,webkit,devices,expect}=await import('@playwright/test');
  const origin='http://127.0.0.1:3314';
  const configurations=[
   ['desktop',chromium,{viewport:{width:1440,height:1000}}],
   ['tablet',webkit,{...devices['iPad Mini']}],
   ['mobile',webkit,{...devices['iPhone 13']}]
  ];
  for(const [label,engine,options] of configurations){
   const browser=await engine.launch({headless:true});
   try{
    for(const [account,path,heading] of [
     [staff,'/gestionale/corsi/'+edition.id+'?tab=allievi','Iscrivi allievo'],
     [staff,'/gestionale/moduli/tesseramenti?stagione='+season+'&persona='+outsider,'Elenco soci'],
     [teacher,'/istruttore?tab=allievi&edizione='+edition.id,'Allievi confermati e storico'],
     [member,'/area-personale/corsi?tab=iscrizioni','Iscrizioni attuali e storiche']
    ]){
     const context=await browser.newContext(options);
     try{
      const page=await context.newPage(),errors=[];
      page.on('pageerror',err=>errors.push(err.message));
      await page.goto(origin+'/accedi');
      await page.locator('input[name=email]').first().fill(account.email);
      await page.locator('input[name=password]').fill(account.password);
      await page.getByRole('button',{name:'Accedi',exact:true}).click();
      await page.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});
      const response=await page.goto(origin+path);
      assert.ok(response?.ok(),'Errore HTTP '+path);
      assert.equal(new URL(page.url()).pathname,path.split('?')[0],'Redirect inatteso');
      if(path.includes('/tesseramenti'))await expect(page.getByRole('heading',{name:heading,exact:true})).toBeVisible({timeout:30000});
      else await expect(page.getByText(heading,{exact:true}).first()).toBeVisible({timeout:30000});
      if(path.includes('/tesseramenti'))await expect(page.getByText('Tessera esterna verificata',{exact:true}).first()).toBeVisible();
      if(path.includes('/area-personale/corsi'))await expect(page.getByText('Sospesa · frequenza non abilitata',{exact:true}).first()).toBeVisible();
      assert.deepEqual(errors,[],'Eccezioni browser in '+path);
     }finally{await context.close();}
    }
    console.log('PASS browser '+label+': segreteria, registro, istruttore, socio');
   }finally{await browser.close();}
  }
 }
}finally{await root.end();}
