WITH rel AS (
 SELECT c.*,n.nspname AS ns FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN ('public','sesto_internal') AND c.relkind IN ('r','p','v','m','S')
 AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')
), fn AS (
 SELECT p.*,n.nspname AS ns,l.lanname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
 WHERE n.nspname IN ('public','sesto_internal') AND p.prokind='f'
 AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
), objects AS (
 SELECT 'relations' AS kind,ns||'.'||relname AS key,jsonb_build_array(relkind,relrowsecurity,relforcerowsecurity,reloptions,pg_get_userbyid(relowner),CASE WHEN relkind IN ('v','m') THEN pg_get_viewdef(oid,false) END)::text AS definition FROM rel
 UNION ALL SELECT 'columns',r.ns||'.'||r.relname||'.'||a.attname,jsonb_build_array(a.attnum,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid),a.attcollation::regcollation::text)::text FROM rel r JOIN pg_attribute a ON a.attrelid=r.oid LEFT JOIN pg_attrdef d ON d.adrelid=r.oid AND d.adnum=a.attnum WHERE a.attnum>0 AND NOT a.attisdropped AND r.relkind<>'S'
 UNION ALL SELECT 'functions',ns||'.'||proname||'('||oidvectortypes(proargtypes)||')',jsonb_build_array(pg_get_functiondef(oid),pg_get_userbyid(proowner),lanname)::text FROM fn
 UNION ALL SELECT 'constraints',r.ns||'.'||r.relname||'.'||c.conname,jsonb_build_array(pg_get_constraintdef(c.oid,false),c.convalidated,c.condeferrable,c.condeferred)::text FROM pg_constraint c JOIN rel r ON r.oid=c.conrelid
 UNION ALL SELECT 'indexes',r.ns||'.'||r.relname||'.'||i.relname,jsonb_build_array(pg_get_indexdef(i.oid),x.indisvalid,x.indisready)::text FROM pg_index x JOIN rel r ON r.oid=x.indrelid JOIN pg_class i ON i.oid=x.indexrelid
 UNION ALL SELECT 'triggers',n.nspname||'.'||c.relname||'.'||t.tgname,jsonb_build_array(pg_get_triggerdef(t.oid,false),t.tgenabled)::text FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE NOT t.tgisinternal AND (c.oid IN (SELECT oid FROM rel) OR t.tgfoid IN (SELECT oid FROM fn))
 UNION ALL SELECT 'policies',p.schemaname||'.'||p.tablename||'.'||p.policyname,jsonb_build_array(p.cmd,p.permissive,p.roles,p.qual,p.with_check)::text FROM pg_policies p WHERE p.schemaname IN ('public','sesto_internal') OR (p.schemaname='storage' AND p.tablename='objects')
 UNION ALL SELECT 'relation_acl',r.ns||'.'||r.relname||':'||role,jsonb_build_array(has_table_privilege(role,r.oid,'SELECT'),has_table_privilege(role,r.oid,'INSERT'),has_table_privilege(role,r.oid,'UPDATE'),has_table_privilege(role,r.oid,'DELETE'),has_table_privilege(role,r.oid,'TRUNCATE'),has_table_privilege(role,r.oid,'REFERENCES'),has_table_privilege(role,r.oid,'TRIGGER'))::text FROM (SELECT * FROM rel WHERE relkind IN ('r','p','v','m') OFFSET 0) r CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) role
 UNION ALL SELECT 'sequence_acl',r.ns||'.'||r.relname||':'||role,jsonb_build_array(has_sequence_privilege(role,r.oid,'USAGE'),has_sequence_privilege(role,r.oid,'SELECT'),has_sequence_privilege(role,r.oid,'UPDATE'))::text FROM (SELECT * FROM rel WHERE relkind='S' OFFSET 0) r CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) role
 UNION ALL SELECT 'column_acl',r.ns||'.'||r.relname||'.'||a.attname,jsonb_build_array(a.attacl)::text FROM rel r JOIN pg_attribute a ON a.attrelid=r.oid WHERE a.attnum>0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
 UNION ALL SELECT 'function_acl',ns||'.'||proname||'('||oidvectortypes(proargtypes)||')',jsonb_build_array(has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE'))::text FROM fn
 UNION ALL SELECT 'enums',n.nspname||'.'||t.typname,jsonb_agg(e.enumlabel ORDER BY e.enumsortorder)::text FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace JOIN pg_enum e ON e.enumtypid=t.oid WHERE n.nspname IN ('public','sesto_internal') GROUP BY n.nspname,t.typname
)
SELECT kind,key,md5(definition) AS fingerprint FROM objects ORDER BY kind,key;
