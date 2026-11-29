// Fail-closed catalog gate for the application surface. No hosted credentials.
const assert=require('node:assert/strict');
const {Client}=require('pg');
const url=process.env.QA_DB_URL||process.env.TEST_0019_DATABASE_URL;
if(!url||!['localhost','127.0.0.1'].includes(new URL(url).hostname))throw Error('Local database only');
const db=new Client({connectionString:url});
const scan=`
WITH rel AS (
 SELECT c.oid,c.relname,c.relkind,c.relrowsecurity,c.reloptions,pg_get_userbyid(c.relowner) owner
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S')
 AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')
), fn AS (
 SELECT p.oid,p.oid::regprocedure::text AS name,p.prorettype,p.prosecdef,p.proconfig,pg_get_userbyid(p.proowner) owner
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname IN ('public','sesto_internal') AND p.prokind='f'
 AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
), tbl AS MATERIALIZED (SELECT * FROM rel WHERE relkind IN ('r','p','v','m'))
SELECT 'unexpected_relation_owner' AS kind,relname AS object FROM rel WHERE owner<>'postgres'
UNION ALL SELECT 'unexpected_function_owner',name FROM fn WHERE owner<>'postgres'
UNION ALL SELECT 'missing_rls',relname FROM rel WHERE relkind IN ('r','p') AND NOT relrowsecurity
UNION ALL SELECT 'anon_relation',relname FROM tbl WHERE has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
UNION ALL SELECT 'dangerous_relation',relname FROM tbl WHERE has_table_privilege('authenticated',oid,'TRUNCATE,REFERENCES,TRIGGER')
UNION ALL SELECT 'column_acl',t.relname||'.'||a.attname FROM tbl t JOIN pg_attribute a ON a.attrelid=t.oid WHERE a.attnum>0 AND NOT a.attisdropped AND (has_column_privilege('anon',t.oid,a.attnum,'SELECT,INSERT,UPDATE,REFERENCES') OR has_column_privilege('authenticated',t.oid,a.attnum,'REFERENCES'))
UNION ALL SELECT 'unsafe_view',relname FROM tbl WHERE relkind='v' AND has_table_privilege('authenticated',oid,'SELECT') AND NOT coalesce('security_invoker=true'=ANY(reloptions),false)
UNION ALL SELECT 'materialized_view_exposed',relname FROM tbl WHERE relkind='m' AND has_table_privilege('authenticated',oid,'SELECT')
UNION ALL SELECT 'anon_sequence',relname FROM rel WHERE CASE WHEN relkind='S' THEN has_sequence_privilege('anon',oid,'USAGE,SELECT,UPDATE') ELSE false END
UNION ALL SELECT 'client_identity_sequence',relname FROM rel WHERE CASE WHEN relkind='S' AND EXISTS(SELECT 1 FROM pg_depend d JOIN pg_attribute a ON a.attrelid=d.refobjid AND a.attnum=d.refobjsubid WHERE d.classid='pg_class'::regclass AND d.objid=rel.oid AND d.refclassid='pg_class'::regclass AND d.deptype='i' AND a.attidentity IN ('a','d')) THEN has_sequence_privilege('authenticated',oid,'USAGE,SELECT,UPDATE') ELSE false END
UNION ALL SELECT 'anon_function',name FROM fn WHERE has_function_privilege('anon',oid,'EXECUTE')
UNION ALL SELECT 'trigger_execute',name FROM fn WHERE prorettype='trigger'::regtype AND has_function_privilege('authenticated',oid,'EXECUTE')
UNION ALL SELECT 'definer_without_search_path',name FROM fn WHERE prosecdef AND NOT EXISTS(SELECT 1 FROM unnest(proconfig) x WHERE x LIKE 'search_path=%')
UNION ALL SELECT 'no_permissive_write_policy',t.relname||':'||perm FROM tbl t CROSS JOIN unnest(ARRAY['INSERT','UPDATE','DELETE']) perm
 WHERE t.relkind IN ('r','p') AND has_table_privilege('authenticated',t.oid,perm)
 AND NOT EXISTS(SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=t.relname AND p.permissive='PERMISSIVE' AND p.cmd IN (perm,'ALL') AND 'authenticated'=ANY(p.roles))
UNION ALL SELECT 'no_permissive_column_write_policy',t.relname||'.'||a.attname||':'||perm FROM tbl t JOIN pg_attribute a ON a.attrelid=t.oid CROSS JOIN unnest(ARRAY['INSERT','UPDATE']) perm
 WHERE t.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped AND has_column_privilege('authenticated',t.oid,a.attnum,perm)
 AND NOT EXISTS(SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=t.relname AND p.permissive='PERMISSIVE' AND p.cmd IN (perm,'ALL') AND 'authenticated'=ANY(p.roles))
UNION ALL SELECT 'anonymous_policy',tablename||'.'||policyname FROM pg_policies WHERE schemaname='public' AND roles && ARRAY['anon','public']::name[]
UNION ALL SELECT 'client_schema_create',r FROM unnest(ARRAY['anon','authenticated']) r WHERE has_schema_privilege(r,'public','CREATE')
ORDER BY 1,2
`;
(async()=>{await db.connect();try{
 const inspect=async()=> (await db.query(scan)).rows;
 assert.deepEqual(await inspect(),[],'Application ACL boundary violation');
 console.log('PASS ownership, RLS, effective client ACLs, views and functions; no managed-owner changes required');
 // Demonstrate fail-closed behavior against future unsafe migrations.
 await db.query('begin');
 try{
  await db.query("create table public.qa_boundary_table(id bigint generated always as identity); grant usage on sequence public.qa_boundary_table_id_seq to authenticated; grant select(id) on public.qa_boundary_table to anon; create function public.qa_boundary_function() returns integer language sql as $$select 1$$; grant execute on function public.qa_boundary_function() to anon;");
  const bad=await inspect();for(const kind of ['missing_rls','column_acl','anon_function','client_identity_sequence'])assert.ok(bad.some(x=>x.kind===kind&&x.object.includes('qa_boundary_')),JSON.stringify(bad));
  await db.query("alter table public.qa_boundary_table enable row level security; revoke usage on sequence public.qa_boundary_table_id_seq from authenticated; revoke select(id) on public.qa_boundary_table from anon; revoke execute on function public.qa_boundary_function() from anon; grant insert on public.qa_boundary_table to authenticated;");
  assert.ok((await inspect()).some(x=>x.kind==='no_permissive_write_policy'&&x.object==='qa_boundary_table:INSERT'));
  await db.query("revoke insert on public.qa_boundary_table from authenticated; create policy qa_boundary_read on public.qa_boundary_table for select to authenticated using (false); grant select on public.qa_boundary_table to authenticated;");
  assert.deepEqual(await inspect(),[]);
  console.log('PASS unsafe future objects and grants rejected; explicitly restricted new table accepted');
 }finally{await db.query('rollback');}
}finally{await db.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
