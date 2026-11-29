const assert=require('node:assert/strict');
const {Client}=require('pg');
const url=process.env.QA_DB_URL||process.env.TEST_0019_DATABASE_URL;
if(!url||!['localhost','127.0.0.1'].includes(new URL(url).hostname))throw Error('Local database only');
const db=new Client({connectionString:url});
(async()=>{await db.connect();try{
 const query=async(q,args=[])=> (await db.query(q,args)).rows;
 const tables=await query("select c.relname,c.oid,c.relkind from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p','v','m') and pg_get_userbyid(c.relowner)='postgres' and not exists(select 1 from pg_depend d where d.classid='pg_class'::regclass and d.objid=c.oid and d.deptype='e')");
 assert.ok(tables.length>=50);
 for(const t of tables){
  for(const p of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']){
   const [{allowed}]=await query("select has_table_privilege('anon',$1::oid,$2) allowed",[t.oid,p]);assert.equal(allowed,false,'anon '+t.relname+' '+p);
  }
  for(const p of ['TRUNCATE','REFERENCES','TRIGGER']){
   const [{allowed}]=await query("select has_table_privilege('authenticated',$1::oid,$2) allowed",[t.oid,p]);assert.equal(allowed,false,'authenticated '+t.relname+' '+p);
  }
 }
 console.log('PASS anonymous table/view access and dangerous client grants removed across '+tables.length+' objects');
 const colGaps=await query("select c.relname,a.attname from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid where n.nspname='public' and c.relkind in ('r','p','v','m') and pg_get_userbyid(c.relowner)='postgres' and a.attnum>0 and not a.attisdropped and not exists(select 1 from pg_depend d where d.classid='pg_class'::regclass and d.objid=c.oid and d.deptype='e') and (has_column_privilege('anon',c.oid,a.attnum,'SELECT,INSERT,UPDATE,REFERENCES') or has_column_privilege('authenticated',c.oid,a.attnum,'REFERENCES'))");
 assert.deepEqual(colGaps,[]);
 console.log('PASS no residual anonymous column grants or authenticated column REFERENCES');
 const unexpectedWrites=await query("select c.relname,a.attname,perm from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid cross join unnest(array['INSERT','UPDATE']) perm where n.nspname='public' and c.relkind in ('r','p') and pg_get_userbyid(c.relowner)='postgres' and a.attnum>0 and not a.attisdropped and not exists(select 1 from pg_depend d where d.classid='pg_class'::regclass and d.objid=c.oid and d.deptype='e') and has_column_privilege('authenticated',c.oid,a.attnum,perm) and not exists(select 1 from pg_policies p where p.schemaname='public' and p.tablename=c.relname and p.permissive='PERMISSIVE' and p.cmd in (perm,'ALL') and 'authenticated'=any(p.roles))");
 assert.deepEqual(unexpectedWrites,[]);
 console.log('PASS column writes without applicable permissive policy revoked');
 const scoped=await query("select a.attname from pg_attribute a where a.attrelid='public.deroghe_iscrizioni_corsi'::regclass and a.attnum>0 and not a.attisdropped and has_column_privilege('authenticated',a.attrelid,a.attnum,'INSERT') order by a.attname");
 assert.deepEqual(scoped.map(x=>x.attname),['iscrizione_id','motivo']);
 console.log('PASS authorized narrow column grants retained for instructor exceptions');
 for(const name of ['eventi_pratica_id_seq','registro_operazioni_id_seq','scelte_iscrizione_id_seq']){
  for(const role of ['anon','authenticated']){
   const [{allowed}]=await query("select has_sequence_privilege($1,$2,'USAGE,SELECT,UPDATE') allowed",[role,'public.'+name]);assert.equal(allowed,false,role+' '+name);
  }
 }
 console.log('PASS three application identity sequences deny direct client access');


 const bad=await query("select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prorettype='trigger'::regtype and pg_get_userbyid(p.proowner)='postgres' and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE'))");assert.deepEqual(bad,[]);
 console.log('PASS all application trigger functions inaccessible directly');
 for(const [sig,role,allowed] of [['public.is_board()','anon',false],['public.is_board()','authenticated',true],['public.registra_pagamento_guidato(uuid,uuid,uuid,numeric,date,text,text,text,uuid)','authenticated',true],['public.riserva_documento_verificato_p0(uuid,jsonb)','authenticated',false],['public.riserva_documento_verificato_p0(uuid,jsonb)','service_role',true]]){
  assert.equal((await query("select has_function_privilege($1,$2,'EXECUTE') allowed",[role,sig]))[0].allowed,allowed,sig+' '+role);
 }
 console.log('PASS required RPC grants and server-only reservation preserved');
 await db.query('begin');
 try{
  await db.query('create table public.qa_privileges_future(id integer); create function public.qa_privileges_future() returns integer language sql as $$select 1$$; create sequence public.qa_privileges_future_seq');
  for(const role of ['anon','authenticated']){
   const [r]=await query("select has_table_privilege($1,'public.qa_privileges_future','SELECT') t,has_function_privilege($1,'public.qa_privileges_future()','EXECUTE') f,has_sequence_privilege($1,'public.qa_privileges_future_seq','USAGE') s",[role]);assert.deepEqual(r,{t:false,f:false,s:false});
  }
  console.log('PASS newly created tables, functions and sequences require explicit client grants');
 }finally{await db.query('rollback');}
 const remaining=await query("select r.rolname,d.defaclobjtype,d.defaclacl::text acl from pg_default_acl d join pg_roles r on r.oid=d.defaclrole join pg_namespace n on n.oid=d.defaclnamespace where n.nspname='public' and r.rolname in ('postgres','supabase_admin') and exists(select 1 from aclexplode(d.defaclacl) a join pg_roles g on g.oid=a.grantee where g.rolname in ('anon','authenticated'))");
 assert.ok(!remaining.some(x=>x.rolname==='postgres'),'application-owner defaults not closed');
 console.log('Managed-owner default ACLs intentionally unchanged; separate ownership boundary gate required. Remaining managed entries: '+remaining.filter(x=>x.rolname==='supabase_admin').length);
}finally{await db.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
