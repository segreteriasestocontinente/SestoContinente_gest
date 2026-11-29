-- Isolated QA candidate only. No hosted database or registry changes.
-- RLS expressions and business functions are deliberately unchanged.
BEGIN;
DO $hardening$
DECLARE o record; col record; perm text; auth_can_execute boolean;
BEGIN
 FOR o IN
  SELECT c.oid,c.relname,c.relkind,c.relrowsecurity
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m')
  AND pg_get_userbyid(c.relowner)='postgres'
  AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')
 LOOP
  IF o.relkind IN ('r','p') AND NOT o.relrowsecurity THEN RAISE EXCEPTION 'Missing RLS: %',o.relname; END IF;
  IF EXISTS(SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=o.relname AND (p.roles && ARRAY['anon','public']::name[]))
  THEN RAISE EXCEPTION 'Unexpected anonymous policy: %',o.relname; END IF;
  -- Remove only public/client grants; do not grant any new table privilege.
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, PUBLIC',o.relname);
  EXECUTE format('REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM authenticated',o.relname);
  -- Explicit column ACLs survive a table-level REVOKE. Remove only
  -- client grants that are forbidden at this object's authorization boundary.
  FOR col IN SELECT attname FROM pg_attribute WHERE attrelid=o.oid AND attnum>0 AND NOT attisdropped AND attacl IS NOT NULL LOOP
   EXECUTE format('REVOKE ALL (%I) ON TABLE public.%I FROM anon, PUBLIC',col.attname,o.relname);
   EXECUTE format('REVOKE REFERENCES (%I) ON TABLE public.%I FROM authenticated',col.attname,o.relname);
   IF o.relkind IN ('r','p') THEN
    FOREACH perm IN ARRAY ARRAY['INSERT','UPDATE'] LOOP
     IF NOT EXISTS(SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=o.relname AND p.permissive='PERMISSIVE' AND (p.cmd=perm OR p.cmd='ALL') AND 'authenticated'=ANY(p.roles))
     THEN EXECUTE format('REVOKE %s (%I) ON TABLE public.%I FROM authenticated',perm,col.attname,o.relname); END IF;
    END LOOP;
   END IF;
  END LOOP;
  IF o.relkind IN ('r','p') THEN
   FOREACH perm IN ARRAY ARRAY['INSERT','UPDATE','DELETE'] LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=o.relname AND p.permissive='PERMISSIVE' AND (p.cmd=perm OR p.cmd='ALL') AND 'authenticated'=ANY(p.roles))
    THEN EXECUTE format('REVOKE %s ON TABLE public.%I FROM authenticated',perm,o.relname); END IF;
   END LOOP;
  END IF;
 END LOOP;
 -- Supabase also grants access to existing sequences. All application-owned
 -- sequences deny anonymous access. Identity sequences require no direct
 -- client sequence privilege for INSERT; leave service_role and owner intact.
 FOR o IN SELECT s.oid,s.relname,EXISTS(SELECT 1 FROM pg_depend d JOIN pg_attribute a ON a.attrelid=d.refobjid AND a.attnum=d.refobjsubid WHERE d.classid='pg_class'::regclass AND d.objid=s.oid AND d.refclassid='pg_class'::regclass AND d.deptype='i' AND a.attidentity IN ('a','d')) AS identity_owned
 FROM pg_class s JOIN pg_namespace n ON n.oid=s.relnamespace
 WHERE n.nspname='public' AND s.relkind='S' AND pg_get_userbyid(s.relowner)='postgres'
 AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=s.oid AND d.deptype='e')
 LOOP
  EXECUTE format('REVOKE ALL ON SEQUENCE public.%I FROM anon, PUBLIC',o.relname);
  IF o.identity_owned THEN
   EXECUTE format('REVOKE ALL ON SEQUENCE public.%I FROM authenticated',o.relname);
  END IF;
 END LOOP;
 -- Trigger EXECUTE is checked at creation, not when an existing trigger fires.
 -- No application client creates triggers. Retain the server's grants.
 FOR o IN SELECT p.oid,p.oid::regprocedure AS sig FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.prorettype='trigger'::regtype
 AND pg_get_userbyid(p.proowner)='postgres'
 LOOP EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated',o.sig); END LOOP;
 -- These two non-trigger helpers had anonymous grants; signed-in callers retain access.
 FOR o IN SELECT p.oid,p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname IN ('is_board','nome_corso_normalizzato')
 LOOP
  auth_can_execute:=has_function_privilege('authenticated',o.oid,'EXECUTE');
  EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon',o.sig);
  IF auth_can_execute THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',o.sig); END IF;
 END LOOP;
 -- Only application-owner defaults are changed. Supabase owns and manages
 -- supabase_admin: do not alter its ACLs, membership or objects.
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'Application migration must run as postgres'; END IF;
 ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, PUBLIC;
 ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, PUBLIC;
 ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated, PUBLIC;
 ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
END
$hardening$;
COMMIT;
