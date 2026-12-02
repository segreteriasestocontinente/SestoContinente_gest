BEGIN;
CREATE TABLE cda14_private.stato_operativo_lab(
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 nuove_scritture boolean NOT NULL,
 modificato_il timestamptz NOT NULL DEFAULT now()
);
INSERT INTO cda14_private.stato_operativo_lab(id,nuove_scritture) VALUES(true,true);
ALTER TABLE cda14_private.stato_operativo_lab ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cda14_private.stato_operativo_lab FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION cda14_private.imposta_arresto_lab(p_arresto boolean) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
BEGIN
 IF p_arresto IS NULL THEN RAISE EXCEPTION 'Stato operativo non valido'; END IF;
 PERFORM public.blocco_tess_p321();
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 UPDATE cda14_private.stato_operativo_lab SET nuove_scritture=NOT p_arresto,modificato_il=now() WHERE id=true;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stato operativo assente'; END IF;
END $f$;
CREATE FUNCTION cda14_private.verifica_scrittura_lab() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE v boolean;
BEGIN
 SELECT nuove_scritture INTO v FROM cda14_private.stato_operativo_lab WHERE id=true FOR SHARE;
 IF v IS DISTINCT FROM true THEN RAISE EXCEPTION 'Nuove scritture CDA sospese: arresto conservativo' USING ERRCODE='P3905'; END IF;
 RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION cda14_private.imposta_arresto_lab(boolean),cda14_private.verifica_scrittura_lab() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER cda14_arresto_delibere BEFORE INSERT OR UPDATE OR DELETE ON public.cda_deliberazioni FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_esiti BEFORE INSERT OR UPDATE OR DELETE ON public.cda_esiti_domande FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_versioni BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.documenti_versioni FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_impronte BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.documenti_impronte FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_sottoscrizioni BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.piani_sottoscrizione FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_consultazione BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.piani_consultazione FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
COMMIT;