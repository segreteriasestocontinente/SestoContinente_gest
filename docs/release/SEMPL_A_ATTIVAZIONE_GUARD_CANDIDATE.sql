-- SEMPL005.C04: block the three direct authenticated activation bypasses reproduced in 46878887097.
-- Additive, no historical rewrite. SECURITY INVOKER is essential: current_user is
-- the actual SQL execution role, NOT a client-supplied claim or a session flag.
-- Existing checked SECURITY DEFINER business operations retain their authority.
-- Privileged maintenance roles are outside the ordinary authenticated API scope.
CREATE FUNCTION sempl_a_private.guard_attivazione_diretta() RETURNS trigger
 LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF current_user IN ('authenticated','anon') AND NEW.stato='attiva' THEN
  IF TG_OP='INSERT' THEN
   RAISE EXCEPTION 'Registrare prima l’adesione da perfezionare; usare la procedura di attivazione confermata' USING ERRCODE='P3915';
  ELSIF OLD.stato IS DISTINCT FROM NEW.stato THEN
   RAISE EXCEPTION 'Attivazione diretta non consentita; usare la procedura confermata o il Consiglio' USING ERRCODE='P3915';
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sempl_a_private.guard_attivazione_diretta() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER aa_sempl005_guard_attivazione BEFORE INSERT OR UPDATE OF stato ON public.adesioni
 FOR EACH ROW EXECUTE FUNCTION sempl_a_private.guard_attivazione_diretta();
