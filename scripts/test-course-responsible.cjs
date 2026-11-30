// Solo PostgreSQL usa-e-getta. Mai utilizzare URL o dati reali.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {Client}=require('pg');
async function main(){
 const connectionString=process.env.TEST_0019_DATABASE_URL;
 const url=new URL(connectionString||'http://invalid');
 assert.ok(process.env.COURSE_QA_LOCAL_ONLY==='1'&&['localhost','127.0.0.1'].includes(url.hostname)&&url.pathname==='/sesto_test_responsible','Database effimero obbligatorio');
 const clients=[];
 async function session(uid){const c=new Client({connectionString});await c.connect();clients.push(c);if(uid){await c.query('set role authenticated');await c.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);}return c;}
 async function scalar(c,q,args=[]){return Object.values((await c.query(q,args)).rows[0])[0];}
 try{
 const root=await session(),staffId=randomUUID(),memberId=randomUUID();
 for(const [id,role] of [[staffId,'amministratore'],[memberId,'socio']]){
  await root.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[id,id+'@example.invalid']);
  await root.query('insert into public.ruoli_utente(utente_id,ruolo) values($1,$2)',[id,role]);
 }
 const staff=await session(staffId),otherStaff=await session(staffId),member=await session(memberId);
 const [first,second,helper,unqualified,learnerA,learnerB]=await Promise.all(Array.from({length:6},()=>scalar(staff,"insert into public.persone(nome,cognome) values('QA',$1) returning id",[randomUUID()])));
 for(const person of [first,second,helper])await staff.query("insert into public.qualifiche_istruttori(persona_id,titolo) values($1,'Istruttore QA')",[person]);
 const season=await scalar(root,"insert into public.stagioni(nome,dal,al,attiva) values($1,current_date-30,current_date+120,false) returning id",['QA '+randomUUID()]);
 for(const person of [learnerA,learnerB]){
  const adhesion=await scalar(root,"insert into public.adesioni(stagione_id,persona_id,stato) values($1,$2,'attiva') returning id",[season,person]);
  await root.query("insert into public.tesseramenti(adesione_id,ente,stato,scade_il,numero_tessera,emessa_il) values($1::uuid,'QA','attiva',current_date+100,$1::uuid::text,(now() AT TIME ZONE 'Europe/Rome')::date)",[adhesion]);
 }
 const catalog=await scalar(staff,"insert into public.corsi(nome,tipo) values($1,'APNEA') returning id",['QA '+randomUUID()]);
 const create="insert into public.edizioni_corsi(corso_id,stagione_id,nome,inizio,fine,direttore_id,stato) values($1,$2,$3,current_date,current_date+30,$4,'attivo') returning id";
 const legacy=await scalar(staff,create,[catalog,season,'Legacy '+randomUUID(),first]);
 const originalAssignment=await scalar(staff,"insert into public.assegnazioni_istruttori(edizione_id,persona_id,ruolo) values($1,$2,'responsabile') returning id",[legacy,first]);
 const help=await scalar(staff,"insert into public.assegnazioni_istruttori(edizione_id,persona_id,ruolo) values($1,$2,'aiuto') returning id",[legacy,helper]);
 for(const person of [learnerA,learnerB])await staff.query("insert into public.iscrizioni_corsi(edizione_id,persona_id,stato) values($1,$2,'iscritto')",[legacy,person]);
 const oldCertificate=await scalar(staff,"insert into public.brevetti_allievi(persona_id,edizione_id,titolo) values($1,$2,'QA storico') returning id",[learnerA,legacy]);
 // Ricostruzione esplicita della sola incoerenza storica su fixture locale.
 await root.query('begin');
 try{await root.query('alter table public.edizioni_corsi disable trigger direttore_edizione; alter table public.edizioni_corsi disable trigger coerenza_direttore');await root.query('update public.edizioni_corsi set direttore_id=null where id=$1',[legacy]);await root.query('alter table public.edizioni_corsi enable trigger direttore_edizione; alter table public.edizioni_corsi enable trigger coerenza_direttore');await root.query('commit');}catch(e){await root.query('rollback');throw e;}
 assert.equal(await scalar(root,'select direttore_id from public.edizioni_corsi where id=$1',[legacy]),null);
 const migration=readFileSync(process.env.COURSE_RESPONSIBLE_MIGRATION,'utf8');
 assert.equal(migration,readFileSync('docs/release/COURSE_RESPONSIBLE_CANDIDATE.sql','utf8'));
 await root.query('begin');try{await root.query(migration);await root.query('commit');}catch(e){await root.query('rollback');throw e;}
 const current=()=>scalar(staff,"select persona_id from public.assegnazioni_istruttori where edizione_id=$1 and ruolo='responsabile'",[legacy]);
 assert.equal(await scalar(root,'select direttore_id from public.edizioni_corsi where id=$1',[legacy]),first);
 assert.equal(await current(),first);
 const changed=await staff.query("update public.edizioni_corsi set direttore_id=$1,note='Modifica atomica' where id=$2 and direttore_id=$3 and stato='attivo' returning id",[second,legacy,first]);
 assert.equal(changed.rowCount,1);assert.equal(await current(),second);
 assert.equal(await scalar(staff,"select id from public.assegnazioni_istruttori where edizione_id=$1 and ruolo='responsabile'",[legacy]),originalAssignment);
 assert.equal(await scalar(staff,"select persona_id from public.assegnazioni_istruttori where id=$1",[help]),helper);
 for(const [person,code] of [[unqualified,'P3512'],[learnerA,'P3421'],[helper,'P3512']])await assert.rejects(staff.query("update public.edizioni_corsi set direttore_id=$1,note='NON SALVARE' where id=$2",[person,legacy]),{code});
 assert.equal(await current(),second);
 assert.equal(await scalar(staff,'select note from public.edizioni_corsi where id=$1',[legacy]),'Modifica atomica');
 const newCertificate=await scalar(staff,"insert into public.brevetti_allievi(persona_id,edizione_id,titolo) values($1,$2,'QA nuovo') returning id",[learnerB,legacy]);
 assert.equal(await scalar(staff,'select rilasciato_da_id from public.brevetti_allievi where id=$1',[newCertificate]),second);
 assert.equal(await scalar(staff,'select rilasciato_da_id from public.brevetti_allievi where id=$1',[oldCertificate]),first);
 await staff.query("update public.brevetti_allievi set note='QA storico invariato' where id=$1",[oldCertificate]);
 assert.equal(await scalar(staff,'select rilasciato_da_id from public.brevetti_allievi where id=$1',[oldCertificate]),first);
 const fresh=await scalar(staff,create,[catalog,season,'Nuovo '+randomUUID(),first]);
 assert.equal(await scalar(staff,"select count(*)::int from public.assegnazioni_istruttori where edizione_id=$1 and ruolo='responsabile' and persona_id=$2",[fresh,first]),1);
 await assert.rejects(staff.query(create,[catalog,season,'Non valido '+randomUUID(),unqualified]),{code:'P3512'});
 await assert.rejects(staff.query("insert into public.assegnazioni_istruttori(edizione_id,persona_id,ruolo) values($1,$2,'responsabile')",[fresh,second]));
 try{assert.equal((await member.query('update public.edizioni_corsi set direttore_id=$1 where id=$2',[first,legacy])).rowCount,0);}catch(e){assert.equal(e.code,'42501');}
 const updates=await Promise.all([staff,otherStaff].map(c=>c.query("update public.edizioni_corsi set direttore_id=$1 where id=$2 and direttore_id=$3 returning id",[first,legacy,second])));
 assert.equal(updates.reduce((n,x)=>n+x.rowCount,0),1);assert.equal(await current(),first);
 assert.equal(await scalar(staff,"select count(*)::int from public.assegnazioni_istruttori where edizione_id=$1 and ruolo='responsabile'",[legacy]),1);
 console.log('PASS: storico riparato, sostituzione atomica, rollback, aiuti preservati, nuovo corso, unicita, concorrenza, RLS, brevetti storici e nuovi');
 }finally{await Promise.all(clients.map(c=>c.end()));}
}
main().catch(e=>{console.error(e.message,e.code||'');process.exitCode=1;});
