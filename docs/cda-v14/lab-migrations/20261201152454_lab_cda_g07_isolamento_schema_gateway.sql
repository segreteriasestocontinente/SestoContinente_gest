BEGIN;
DO $t$
DECLARE r record; prior jsonb; after_acl jsonb; fn_before text; fn_after text; grants integer:=0;
BEGIN
 IF (SELECT count(*) FROM supabase_migrations.schema_migrations)<>53 OR EXISTS(SELECT 1 FROM public.persone) OR EXISTS(SELECT 1 FROM auth.users) OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname='cda_h4_app') THEN RAISE EXCEPTION 'LAB non nello stato H4 atteso'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a WHERE n.nspname='public' AND a.grantee=0 AND a.privilege_type='USAGE') THEN RAISE EXCEPTION 'ACL iniziale diversa'; END IF;
 SELECT jsonb_object_agg(rolname,jsonb_build_array(has_schema_privilege(oid,'public','USAGE'),has_schema_privilege(oid,'public','CREATE'),has_schema_privilege(oid,'public','USAGE WITH GRANT OPTION'),has_schema_privilege(oid,'public','CREATE WITH GRANT OPTION'))) INTO prior FROM pg_roles WHERE rolname NOT IN ('cda_h4_gateway','cda_h4_app');
 SELECT md5(string_agg(oid::text||':'||coalesce(proacl::text,'NULL'),',' ORDER BY oid)) INTO fn_before FROM pg_proc WHERE pronamespace='public'::regnamespace;
 REVOKE USAGE ON SCHEMA public FROM PUBLIC;
 FOR r IN SELECT rolname,oid FROM pg_roles WHERE rolname NOT IN ('cda_h4_gateway','cda_h4_app') LOOP
  IF (prior->r.rolname->>0)::boolean AND NOT has_schema_privilege(r.oid,'public','USAGE') THEN
   EXECUTE format('GRANT USAGE ON SCHEMA public TO %I',r.rolname); grants:=grants+1;
  END IF;
 END LOOP;
 SELECT jsonb_object_agg(rolname,jsonb_build_array(has_schema_privilege(oid,'public','USAGE'),has_schema_privilege(oid,'public','CREATE'),has_schema_privilege(oid,'public','USAGE WITH GRANT OPTION'),has_schema_privilege(oid,'public','CREATE WITH GRANT OPTION'))) INTO after_acl FROM pg_roles WHERE rolname NOT IN ('cda_h4_gateway','cda_h4_app');
 SELECT md5(string_agg(oid::text||':'||coalesce(proacl::text,'NULL'),',' ORDER BY oid)) INTO fn_after FROM pg_proc WHERE pronamespace='public'::regnamespace;
 IF prior IS DISTINCT FROM after_acl OR fn_before IS DISTINCT FROM fn_after THEN RAISE EXCEPTION 'ACL legacy cambiate'; END IF;
 IF has_schema_privilege('cda_h4_gateway','public','USAGE') OR has_schema_privilege('cda_h4_gateway','public','CREATE') THEN RAISE EXCEPTION 'Gateway non isolato'; END IF;
 IF grants<>20 OR (SELECT count(*) FROM jsonb_object_keys(prior))<>30 THEN RAISE EXCEPTION 'Assetto ruoli differente dal dry run'; END IF;
END $t$;
CREATE ROLE cda_h4_app NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT cda_h4_gateway TO cda_h4_app WITH INHERIT FALSE, SET TRUE, ADMIN FALSE;
DO $t$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['cda_h4_app','cda_h4_gateway'] LOOP
 IF EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname NOT IN ('pg_catalog','information_schema','cda14_private') AND n.nspname NOT LIKE 'pg_temp_%' AND n.nspname NOT LIKE 'pg_toast_temp_%' AND has_schema_privilege(r,n.oid,'USAGE')) THEN RAISE EXCEPTION 'Schema inatteso accessibile: %',r; END IF;
 IF EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname NOT LIKE 'pg_temp_%' AND n.nspname NOT LIKE 'pg_toast_temp_%' AND has_schema_privilege(r,n.oid,'CREATE')) THEN RAISE EXCEPTION 'CREATE schema inatteso: %',r; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles pr WHERE pr.rolname NOT IN ('cda_h4_app','cda_h4_gateway') AND pg_has_role(r,pr.oid,'SET')) THEN RAISE EXCEPTION 'SET ROLE inatteso: %',r; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r AND (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)) THEN RAISE EXCEPTION 'Attributi ruolo non sicuri: %',r; END IF;
 END LOOP;
 IF NOT pg_has_role('cda_h4_app','cda_h4_gateway','SET') OR pg_has_role('cda_h4_app','cda_h4_gateway','USAGE') THEN RAISE EXCEPTION 'Membership non conforme'; END IF;
 IF has_schema_privilege('cda_h4_app','cda14_private','USAGE') OR has_function_privilege('cda_h4_app','cda14_private.gateway_h4(uuid,uuid,text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Accesso prima di SET ROLE'; END IF;
 IF NOT has_schema_privilege('cda_h4_gateway','cda14_private','USAGE') OR NOT has_function_privilege('cda_h4_gateway','cda14_private.gateway_h4(uuid,uuid,text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Gateway non disponibile'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='cda14_private' AND c.relkind IN ('r','v','p','m') AND (has_table_privilege('cda_h4_gateway',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('cda_h4_app',c.oid,'SELECT,INSERT,UPDATE,DELETE'))) THEN RAISE EXCEPTION 'Accesso diretto inatteso'; END IF;
END $t$;
COMMIT;