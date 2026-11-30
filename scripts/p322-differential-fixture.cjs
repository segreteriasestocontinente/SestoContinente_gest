// A synthetic legacy card must survive the production-shaped differential without rewrite.
const assert=require('node:assert/strict'),{Client}=require('pg'),fs=require('node:fs');
const url=process.env.QA_DB_URL,phase=process.argv[2],file='artifacts/p322-schema-delta/legacy-card.json';
assert.ok(process.env.QA_ISOLATED_ENV==='true'&&process.env.MEMBER_QA_LOCAL_ONLY==='1'&&url&&['localhost','127.0.0.1'].includes(new URL(url).hostname));
const ids={person:'c0000000-0000-4000-8000-000000000001',season:'c0000000-0000-4000-8000-000000000002',adhesion:'c0000000-0000-4000-8000-000000000003',card:'c0000000-0000-4000-8000-000000000004'};
const select="select id,adesione_id,ente,numero_tessera,emessa_il::text,scade_il::text,stato,note from public.tesseramenti where id=$1";
(async()=>{const db=new Client({connectionString:url});await db.connect();try{
 if(phase==='before'){
  await db.query("insert into public.persone(id,nome,cognome) values($1,'QA','Differential legacy')",[ids.person]);
  await db.query("insert into public.stagioni(id,nome,dal,al,attiva) values($1,'QA differential legacy',current_date-30,current_date+120,false)",[ids.season]);
  await db.query("insert into public.adesioni(id,persona_id,stagione_id,stato) values($1,$2,$3,'da_perfezionare')",[ids.adhesion,ids.person,ids.season]);
  await db.query("insert into public.tesseramenti(id,adesione_id,ente,numero_tessera,emessa_il,scade_il,stato,note) values($1,$2,'QA legacy','LEGACY-001',(now() AT TIME ZONE 'Europe/Rome')::date,current_date+90,'attiva','Preserve historical fields')",[ids.card,ids.adhesion]);
  fs.writeFileSync(file,JSON.stringify((await db.query(select,[ids.card])).rows[0]));
 }else if(phase==='after'){
  assert.deepEqual((await db.query(select,[ids.card])).rows[0],JSON.parse(fs.readFileSync(file)));
  const v=(await db.query("select revisione::int,ente_id,numero_obbligatorio_snapshot from public.tesseramenti where id=$1",[ids.card])).rows[0];
  assert.deepEqual(v,{revisione:1,ente_id:null,numero_obbligatorio_snapshot:true});
  assert.equal((await db.query("select count(*)::int as n from public.tesseramenti_revisioni where tessera_id=$1",[ids.card])).rows[0].n,0);
  const x=(await db.query("select to_regclass('public.tesseramenti_ente_normalizzato_p321') is null as old_index_gone,to_regprocedure('public.valida_tessera_p321()') is null as old_validator_gone,to_regclass('public.tesseramenti_adesione_ente_normalizzato_p321') is not null as new_index_present")).rows[0];
  assert.deepEqual(x,{old_index_gone:true,old_validator_gone:true,new_index_present:true});
  console.log('PASS legacy row preserved without history fabrication; new safeguards replace old ones');
 }else throw Error('invalid phase');
}finally{await db.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
