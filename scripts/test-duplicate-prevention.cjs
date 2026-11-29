const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Client}=require('pg');
async function main(){
 const url=process.env.TEST_0019_DATABASE_URL;
 const u=new URL(url);assert.ok(['127.0.0.1','localhost'].includes(u.hostname)&&u.pathname==='/sesto_test_duplicates');
 const [a,b]=[new Client({connectionString:url}),new Client({connectionString:url})];
 await Promise.all([a.connect(),b.connect()]);
 const scalar=async(c,sql,args=[])=>Object.values((await c.query(sql,args)).rows[0])[0];
 const race=async(sql,left,right)=>{
  const result=await Promise.allSettled([a.query(sql,left),b.query(sql,right)]);
  assert.equal(result.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(result.map(x=>x.status==='rejected'?{code:x.reason.code,message:x.reason.message}:x.status)));
  assert.equal(result.filter(x=>x.status==='rejected'&&x.reason.code==='23505').length,1);
 };
 try{
  const suffix=randomUUID().replaceAll('-','');
  const equipment='QA-'+suffix;
  await race("insert into public.attrezzature(codice,categoria) values($1,'QA')",[equipment],[' '+equipment.toLowerCase()+' ']);
  assert.equal(await scalar(a,'select count(*)::int from public.attrezzature where upper(btrim(codice))=$1',[equipment.toUpperCase()]),1);
  const p1=randomUUID(),p2=randomUUID(),p3=randomUUID(),u1=randomUUID(),u2=randomUUID();
  await a.query("insert into public.persone(id,nome,cognome) values($1,'Uno','QA'),($2,'Due','QA'),($3,'Tre','QA')",[p1,p2,p3]);
  await a.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now()),($3,$4,now())",[u1,u1+'@example.invalid',u2,u2+'@example.invalid']);
  await race("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'titolare')",[u1,p1],[u2,p1]);
  const owner=await scalar(a,"select utente_id from public.collegamenti_persone where persona_id=$1 and relazione='titolare'",[p1]);
  await assert.rejects(a.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'titolare')",[owner,p2]),{code:'23505'});
  await a.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'tutore'),($1,$3,'tutore')",[owner,p2,p3]);
  assert.equal(await scalar(a,"select count(*)::int from public.collegamenti_persone where utente_id=$1 and relazione='tutore'",[owner]),2);
  const season=await scalar(a,'select id from public.stagioni where attiva limit 1');
  assert.ok(season);
  await race("insert into public.adesioni(persona_id,stagione_id,stato) values($1,$2,'da_perfezionare')",[p1,season],[p1,season]);
  const doc=await scalar(a,"insert into public.documenti(nome,categoria,ambito,visibilita,utente_id,persona_id,percorso_storage,mime,dimensione_bytes,caricato_da) values('QA','Certificato medico','personale','proprietario',$1,$2,$3,'application/pdf',10,$1) returning id",[owner,p1,owner+'/certificati/'+suffix+'.pdf']);
  await a.query("insert into storage.objects(bucket_id,name,owner_id) values('sesto-documenti',$1,$2)",[owner+'/certificati/'+suffix+'.pdf',owner]);
  await race("insert into public.certificati_medici(persona_id,documento_id,rilasciato_il,scade_il) values($1,$2,current_date,current_date+365)",[p1,doc],[p1,doc]);
  assert.equal(await scalar(a,'select count(*)::int from public.documenti where id=$1',[doc]),1);
  assert.equal(await scalar(a,'select count(*)::int from public.certificati_medici where documento_id=$1',[doc]),1);
  // Missing CF: matching normalized identity is quarantined atomically,
  // but same names with different birth dates remain legitimate.
  const nm='QA '+suffix;
  const noCF="insert into public.persone(nome,cognome,data_nascita) values($1,$2,$3)";
  const collision=await Promise.allSettled([a.query(noCF,[nm,'Omonimo','1980-01-01']),b.query(noCF,[' '+nm.toLowerCase()+' ',' OMONIMO ','1980-01-01'])]);
  assert.equal(collision.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(collision.map(x=>x.status==='rejected'?{code:x.reason.code,message:x.reason.message}:x.status)));
  assert.equal(collision.filter(x=>x.status==='rejected'&&x.reason.code==='P3512').length,1);
  await a.query(noCF,[nm,'Omonimo','1981-01-01']);
  console.log('PASS incomplete identity duplicate refused, distinct birth date allowed');
  const hash='a'.repeat(64),docScope="insert into public.documenti(nome,categoria,ambito,visibilita,persona_id,percorso_storage,mime,dimensione_bytes,caricato_da,impronta_invii_p0) values('QA','Altro','associazione','staff',$1,$2,'application/pdf',10,$3,$4)";
  await race(docScope,[p1,u1+'/qa-'+suffix+'.pdf',u1,hash],[p1,u2+'/qa-'+suffix+'.pdf',u2,hash]);
  await a.query(docScope,[p2,u1+'/other-'+suffix+'.pdf',u1,hash]);
  console.log('PASS scoped document duplicate from distinct uploaders, distinct destination allowed');
  // Existing person with an existing adhesion and document, not a second person.
  const applicant=randomUUID(),identity=randomUUID(),other=randomUUID(),request=randomUUID();
  const staff='00000000-0000-4000-8000-000000000020';
  const email=applicant+'@example.invalid';
  await a.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())",[applicant,email]);
  await a.query("insert into public.persone(id,nome,cognome,data_nascita,codice_fiscale) values($1,'Mario','Collaudo','1990-01-01',$2)",[identity,'CLLMRA90A01H501A']);
  await a.query("insert into public.persone(id,nome,cognome) values($1,'Altra','Persona')",[other]);
  await a.query("update public.persone set email=$2,stato_nascita='Italia',provincia_nascita='RE',codice_catastale_nascita='H223' where id=$1",[identity,email]);
  const existingAdhesion=await scalar(a,"insert into public.adesioni(persona_id,stagione_id,stato) values($1,$2,'da_perfezionare') returning id",[identity,season]);
  const existingDoc=await scalar(a,"insert into public.documenti(nome,categoria,ambito,visibilita,utente_id,persona_id,percorso_storage,mime,dimensione_bytes,caricato_da) values('Storico','Altro','personale','proprietario',$1,$2,$3,'application/pdf',10,$1) returning id",[applicant,identity,applicant+'/storico-'+suffix+'.pdf']);
  await a.query("insert into public.richieste(id,utente_id,stato,nome,cognome,data_nascita,luogo_nascita,codice_fiscale,indirizzo,cap,comune,telefono,presa_visione,informativa_versione,flag_statuto,flag_privacy,versione_statuto,versione_privacy,stato_nascita,provincia_nascita) values($1,$2,'in_verifica','Mario','Collaudo','1990-01-01','Reggio Emilia','CLLMRA90A01H501A','Via QA','42100','Reggio Emilia','000',true,'QA',true,true,'QA','QA','Italia','RE')",[request,applicant]);
  await b.query('set role authenticated');
  await b.query("select set_config('request.jwt.claim.sub',$1,false)",[applicant]);
  const approve="select public.collega_anagrafica_e_approva($1,$2,true,'Identita verificata in collaudo')";
  await assert.rejects(b.query(approve,[request,identity]),{code:'42501'});
  await b.query("select set_config('request.jwt.claim.sub',$1,false)",[staff]);
  await assert.rejects(b.query(approve,[request,other]),{code:'P0001'});
  assert.equal(await scalar(a,"select stato::text from public.richieste where id=$1",[request]),'in_verifica');
  await b.query(approve,[request,identity]);
  assert.equal(await scalar(a,"select persona_id from public.richieste where id=$1 and stato='approvata'",[request]),identity);
  assert.equal(await scalar(a,"select id from public.adesioni where persona_id=$1 and stagione_id=$2",[identity,season]),existingAdhesion);
  assert.equal(await scalar(a,"select persona_id from public.documenti where id=$1",[existingDoc]),identity);
  assert.equal(await scalar(a,"select codice_catastale_nascita from public.persone where id=$1",[identity]),'H223');
  assert.equal(await scalar(a,"select count(*)::int from public.persone where upper(codice_fiscale)='CLLMRA90A01H501A'"),1);
  assert.equal(await scalar(a,"select count(*)::int from public.collegamenti_persone where utente_id=$1 and persona_id=$2 and relazione='titolare'",[applicant,identity]),1);
  await assert.rejects(b.query(approve,[request,identity]),{code:'P0001'});
  // Payment retry uses the same token; equal installments with different
  // tokens remain possible, so amount/date alone must never be unique.
  const quota=await scalar(a,"insert into public.quote_associative(persona_id,stagione_id,importo_dovuto) values($1,$2,100) returning id",[identity,season]);
  const key=randomUUID();
  const pay="select public.registra_pagamento_guidato($1,$2,null,$3,current_date,'contanti','QA','',$4)";
  const first=await scalar(b,pay,[identity,quota,20,key]);
  assert.equal(await scalar(b,pay,[identity,quota,20,key]),first);
  await assert.rejects(b.query(pay,[identity,quota,21,key]),{code:'P3402'});
  const secondKey=randomUUID();
  await assert.rejects(b.query(pay,[identity,quota,20,secondKey]),{code:'P3511'});
  const verified="select public.registra_pagamento_verificato($1,$2,null,$3,current_date,'contanti','QA','',$4,true)";
  const second=await scalar(b,verified,[identity,quota,20,secondKey]);
  assert.equal(await scalar(b,pay,[identity,quota,20,secondKey]),second);
  await assert.rejects(b.query("select public.registra_pagamento_guidato_interno_p0($1,$2,null,$3,current_date,'contanti','QA','',$4)",[identity,quota,20,randomUUID()]),{code:'42501'});
  assert.notEqual(first,second);
  assert.equal(await scalar(a,"select count(*)::int from public.pagamenti where quota_id=$1",[quota]),2);
  assert.equal(Number(await scalar(a,"select sum(importo) from public.pagamenti where quota_id=$1",[quota])),40);
  console.log('PASS payment retry idempotency, changed payload rejected, legitimate second installment');
  // Historical import must not duplicate an existing CF even when a caller
  // forges an empty error list on the staging RPC.
  const row={dati:{codice_fiscale:'  cllmra90a01h501a  ',nome:'Mario',cognome:'Collaudo'},errori:[]};
  const batch=await scalar(b,"select public.crea_anteprima_importazione('soci',true,$1::jsonb)",[JSON.stringify([row])]);
  await assert.rejects(b.query("select public.conferma_importazione($1)",[batch]),{code:'P0001'});
  assert.equal(await scalar(a,"select stato from public.importazioni_batch where id=$1",[batch]),'anteprima');
  assert.equal(await scalar(a,"select count(*)::int from public.persone where upper(btrim(codice_fiscale))='CLLMRA90A01H501A'"),1);
  console.log('PASS historical import duplicate refused in database, batch preserved');
  // A minor's existing record can be linked only to the actual verified
  // guardian account, never an account claiming a matching name alone.
  const guardian=randomUUID(),minor=randomUUID(),guardianAccount=randomUUID(),minorRequest=randomUUID();
  const guardianEmail=guardianAccount+'@example.invalid';
  await a.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())",[guardianAccount,guardianEmail]);
  await a.query("insert into public.persone(id,nome,cognome,email) values($1,'Tutore','QA',$2)",[guardian,guardianEmail]);
  await a.query("insert into public.persone(id,nome,cognome,data_nascita,codice_fiscale) values($1,'Minore','QA','2015-01-01','QAMNR15A01H501X')",[minor]);
  await a.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'titolare')",[guardianAccount,guardian]);
  await a.query("insert into public.richieste(id,utente_id,stato,nome,cognome,data_nascita,luogo_nascita,codice_fiscale,indirizzo,cap,comune,telefono,nome_tutore,cognome_tutore,parentela_tutore,presa_visione,informativa_versione,flag_statuto,flag_privacy,versione_statuto,versione_privacy) values($1,$2,'in_verifica','Minore','QA','2015-01-01','Reggio Emilia','QAMNR15A01H501X','Via QA','42100','Reggio Emilia','000','Tutore','QA','genitore',true,'QA',true,true,'QA','QA')",[minorRequest,guardianAccount]);
  await assert.rejects(b.query(approve,[minorRequest,minor]),{code:'P0001'});
  assert.equal(await scalar(a,"select count(*)::int from public.collegamenti_persone where persona_id=$1",[minor]),0);
  await a.query("insert into public.relazioni_tutori(minore_id,tutore_id,parentela) values($1,$2,'genitore')",[minor,guardian]);
  await b.query(approve,[minorRequest,minor]);
  assert.equal(await scalar(a,"select persona_id from public.richieste where id=$1 and stato='approvata'",[minorRequest]),minor);
  assert.equal(await scalar(a,"select count(*)::int from public.collegamenti_persone where utente_id=$1 and persona_id=$2 and relazione='tutore'",[guardianAccount,minor]),1);
  assert.equal(await scalar(a,"select count(*)::int from public.collegamenti_persone where utente_id=$1 and relazione='titolare'",[guardianAccount]),1);
  console.log('PASS minor linked only after pre-existing guardian relation, no new guardian identity');
  // Exercise raw table writes as the same authenticated database roles
  // used by PostgREST. The test data are synthetic, local and disposable.
  for(const role of ['anon','authenticated']){
   for(const permission of ['INSERT','UPDATE','DELETE','TRUNCATE']){
    assert.equal(await scalar(a,"select has_table_privilege($1,'public.pagamenti',$2)",[role,permission]),false,role+' '+permission);
   }
  }
  const directPayment="insert into public.pagamenti(persona_id,quota_id,importo,data_pagamento,metodo,idempotency_key,registrato_da) values($1,$2,5,current_date,'contanti',$3,$4)";
  await assert.rejects(b.query(directPayment,[identity,quota,randomUUID(),staff]),{code:'42501'});
  await b.query("select set_config('request.jwt.claim.sub',$1,false)",[applicant]);
  await assert.rejects(b.query(directPayment,[identity,quota,randomUUID(),applicant]),{code:'42501'});
  await assert.rejects(b.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'tutore')",[applicant,other]),{code:'42501'});
  await assert.rejects(b.query("insert into public.relazioni_tutori(minore_id,tutore_id,parentela) values($1,$2,'genitore')",[minor,identity]),{code:'42501'});
  // A denied update may be filtered by RLS or rejected earlier by an ACL.
  // Never accept another SQL error, a changed row, or a mutated fixture.
  async function deniedUpdate(sql,args){
   try{assert.equal((await b.query(sql,args)).rowCount,0);}
   catch(e){if(e.code!=='42501')throw e;}
  }
  const oldRequestState=await scalar(a,"select stato::text from public.richieste where id=$1",[minorRequest]);
  const oldCertificateState=await scalar(a,"select esito_verifica::text from public.certificati_medici where documento_id=$1",[doc]);
  await deniedUpdate("update public.richieste set stato='respinta' where id=$1 returning id",[minorRequest]);
  await deniedUpdate("update public.certificati_medici set esito_verifica='valido' where id=(select id from public.certificati_medici where documento_id=$1) returning id",[doc]);
  assert.equal(await scalar(a,"select stato::text from public.richieste where id=$1",[minorRequest]),oldRequestState);
  assert.equal(await scalar(a,"select esito_verifica::text from public.certificati_medici where documento_id=$1",[doc]),oldCertificateState);
  await assert.rejects(b.query(verified,[identity,quota,5,randomUUID()]),{code:'42501'});
  const writeDocument="insert into public.documenti(nome,categoria,ambito,visibilita,utente_id,persona_id,percorso_storage,mime,dimensione_bytes,caricato_da,impronta_invii_p0) values('QA','Certificato medico','personale','proprietario',$1,$2,$3,'application/pdf',10,$1,$4)";
  await assert.rejects(b.query(writeDocument,[applicant,other,applicant+'/certificati/foreign-'+suffix+'.pdf','b'.repeat(64)]),{code:'42501'});
  await assert.rejects(b.query(writeDocument,[applicant,identity,applicant+'/certificati/own-'+suffix+'.pdf','b'.repeat(64)]),{code:'42501'});
  const data={nome:'QA',categoria:'Certificato medico',ambito:'personale',visibilita:'proprietario',utente_id:applicant,persona_id:identity,percorso_storage:applicant+'/certificati/'+ 'd'.repeat(64)+'.pdf',mime:'application/pdf',dimensione_bytes:10,caricato_da:applicant,impronta_invii_p0:'b'.repeat(64)};
  const reserve="select public.riserva_documento_verificato_p0($1,$2::jsonb)";
  await assert.rejects(b.query(reserve,[applicant,JSON.stringify(data)]),{code:'42501'});
  await b.query('reset role');await b.query('set role service_role');
  await assert.rejects(b.query(reserve,[applicant,JSON.stringify({...data,persona_id:other})]),{code:'42501'});
  const reserved=await scalar(b,reserve,[applicant,JSON.stringify(data)]);assert.ok(reserved);
  assert.equal(await scalar(a,"select utente_id from public.registro_operazioni where tabella='documenti' and operazione='INSERT' and record_id=$1",[reserved]),applicant);
  await assert.rejects(b.query(reserve,[randomUUID(),JSON.stringify(data)]),{code:'42501'});
  await assert.rejects(b.query(reserve,[applicant,JSON.stringify({...data,caricato_da:other})]),{code:'22023'});

  await assert.rejects(b.query(reserve,[applicant,JSON.stringify({...data,percorso_storage:applicant+'/certificati/'+'e'.repeat(64)+'.pdf'})]),{code:'23505'});
  await b.query('reset role');await b.query('set role authenticated');
  await assert.rejects(b.query("update public.documenti set impronta_invii_p0=null where id=$1",[reserved]),{code:'42501'});
  assert.equal(await scalar(a,"select count(*)::int from public.documenti where persona_id=$1 and impronta_invii_p0=$2",[identity,'b'.repeat(64)]),1);
  assert.equal(await scalar(a,"select count(*)::int from public.documenti where persona_id=$1 and impronta_invii_p0=$2",[other,'b'.repeat(64)]),0);
  assert.equal(await scalar(a,"select count(*)::int from public.pagamenti where quota_id=$1",[quota]),2);
  console.log('PASS direct authenticated table writes: payments, links, guardian relation, approval, medical status and foreign document namespace protected');

  console.log('PASS existing identity linkage, authorization, existing adhesion/document preserved, repeat approval rejected');
  console.log('PASS concurrent normalized equipment, one owner, one personal account, multiple tutor links, season adhesion and one certificate per document');
 }finally{await Promise.all([a.end(),b.end()]);}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
