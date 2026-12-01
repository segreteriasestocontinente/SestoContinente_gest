-- SEMPL-008 candidate. Apply only to the disposable local schema, in one transaction.
-- No changes to existing CdA functions, triggers, RLS or account permissions.
ALTER TABLE public.adesioni ADD COLUMN revisione_sempl integer NOT NULL DEFAULT 1 CHECK (revisione_sempl>0);
CREATE SCHEMA sempl_a_private;
REVOKE ALL ON SCHEMA sempl_a_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE sempl_a_private.rettifiche_adesione (
 id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
 adesione_id uuid NOT NULL, operatore_id uuid NOT NULL,
 persona_prima uuid NOT NULL, stagione_prima uuid NOT NULL,
 persona_dopo uuid NOT NULL, stagione_dopo uuid NOT NULL,
 revisione_prima integer NOT NULL CHECK(revisione_prima>0),
 motivo text NOT NULL CHECK(pg_catalog.char_length(pg_catalog.btrim(motivo)) BETWEEN 5 AND 500),
 transazione bigint NOT NULL, registrata_il timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
 applicata_il timestamptz,
 UNIQUE(adesione_id,revisione_prima)
);
ALTER TABLE sempl_a_private.rettifiche_adesione ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE sempl_a_private.rettifiche_adesione FROM PUBLIC,anon,authenticated,service_role;

-- Definer needed only to consume a private transaction-bound authorization.
-- No client can create or change an authorization row.
CREATE FUNCTION sempl_a_private.guard_adesione() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  NEW.revisione_sempl:=1;
  RETURN NEW;
 END IF;
 IF (NEW.persona_id,NEW.stagione_id) IS DISTINCT FROM (OLD.persona_id,OLD.stagione_id) THEN
  UPDATE sempl_a_private.rettifiche_adesione
  SET applicata_il=pg_catalog.clock_timestamp()
  WHERE adesione_id=OLD.id AND operatore_id=auth.uid()
    AND transazione=pg_catalog.txid_current() AND applicata_il IS NULL
    AND revisione_prima=OLD.revisione_sempl
    AND (persona_prima,stagione_prima,persona_dopo,stagione_dopo)=(OLD.persona_id,OLD.stagione_id,NEW.persona_id,NEW.stagione_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Identità adesione protetta: usare la rettifica autorizzata' USING ERRCODE='P3901'; END IF;
  IF (NEW.stato,NEW.verbale_cda_id,NEW.data_approvazione,NEW.note) IS DISTINCT FROM (OLD.stato,OLD.verbale_cda_id,OLD.data_approvazione,OLD.note) THEN
   RAISE EXCEPTION 'Rettifica strutturale non modifica stato, verbale, data o note' USING ERRCODE='P3901';
  END IF;
 END IF;
 NEW.revisione_sempl:=OLD.revisione_sempl+1;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sempl_a_private.guard_adesione() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_sempl008_guard_adesione BEFORE INSERT OR UPDATE ON public.adesioni
 FOR EACH ROW EXECUTE FUNCTION sempl_a_private.guard_adesione();

-- Exceptional correction of a never-modified, unlinked pending adhesion only.
-- Do not infer historical facts, transfer dependent records or activate membership.
CREATE FUNCTION sempl_a_private.rettifica_adesione(p_id uuid,p_revisione integer,p_persona uuid,p_stagione uuid,p_motivo text,p_conferma boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.adesioni%ROWTYPE; actor uuid:=auth.uid(); audit_id uuid; new_revision integer; n bigint;
BEGIN
 IF actor IS NULL OR NOT coalesce(public.is_admin(),false) THEN RAISE EXCEPTION 'Solo amministratore abilitato' USING ERRCODE='42501'; END IF;
 IF p_id IS NULL OR p_persona IS NULL OR p_stagione IS NULL OR p_revisione IS NULL OR p_revisione<1 OR p_conferma IS DISTINCT FROM true
    OR p_motivo IS NULL OR pg_catalog.char_length(pg_catalog.btrim(p_motivo)) NOT BETWEEN 5 AND 500 THEN
  RAISE EXCEPTION 'Rettifica non confermata o dati non validi' USING ERRCODE='P3904';
 END IF;
 -- Lock account and role against concurrent disable/revocation.
 PERFORM 1 FROM auth.users WHERE id=actor AND deleted_at IS NULL AND (banned_until IS NULL OR banned_until<=pg_catalog.now()) FOR SHARE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'Account non abilitato' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.ruoli_utente WHERE utente_id=actor AND ruolo='amministratore' FOR SHARE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ruolo non autorizzato' USING ERRCODE='42501'; END IF;
 IF NOT pg_catalog.pg_try_advisory_xact_lock(321,3701) THEN RAISE EXCEPTION 'Operazione concorrente' USING ERRCODE='55P03'; END IF;
 SELECT * INTO a FROM public.adesioni WHERE id=p_id FOR UPDATE NOWAIT;
 IF NOT FOUND OR a.revisione_sempl IS DISTINCT FROM p_revisione THEN RAISE EXCEPTION 'Adesione cambiata' USING ERRCODE='P3902'; END IF;
 IF a.stato<>'da_perfezionare' OR a.verbale_cda_id IS NOT NULL OR a.revisione_sempl<>1 THEN RAISE EXCEPTION 'Adesione storica o già modificata' USING ERRCODE='P3903'; END IF;
 IF (a.persona_id,a.stagione_id)=(p_persona,p_stagione) THEN RAISE EXCEPTION 'Nessuna rettifica da applicare' USING ERRCODE='P3904'; END IF;
 -- Existing dependency inspector covers any FK into the adhesion, including CdA.
 IF EXISTS(SELECT 1 FROM public.admin_fk_dipendenze('public','adesioni',p_id)) THEN RAISE EXCEPTION 'Dati collegati protetti' USING ERRCODE='P3903'; END IF;
 -- Exception-only locks protect checks not represented by FK into adesioni.
 -- NOWAIT: do not block normal activities waiting for an exceptional correction.
 LOCK TABLE public.collegamenti_persone,public.documenti,public.edizioni_corsi,public.iscrizioni_corsi,
  public.pagamenti,public.quote_associative,public.richieste,public.tesseramenti,public.tesseramenti_revisioni
  IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 -- Recheck after the locks.
 IF EXISTS(SELECT 1 FROM public.admin_fk_dipendenze('public','adesioni',p_id))
 OR EXISTS(SELECT 1 FROM public.tesseramenti_revisioni WHERE adesione_id=p_id)
 OR EXISTS(SELECT 1 FROM public.collegamenti_persone WHERE persona_id IN(a.persona_id,p_persona))
 OR EXISTS(SELECT 1 FROM public.richieste WHERE persona_id IN(a.persona_id,p_persona))
 OR EXISTS(SELECT 1 FROM public.documenti WHERE persona_id IN(a.persona_id,p_persona))
 OR EXISTS(SELECT 1 FROM public.pagamenti WHERE persona_id IN(a.persona_id,p_persona))
 OR EXISTS(SELECT 1 FROM public.quote_associative q WHERE (q.persona_id,q.stagione_id) IN ((a.persona_id,a.stagione_id),(p_persona,p_stagione)))
 OR EXISTS(SELECT 1 FROM public.iscrizioni_corsi i JOIN public.edizioni_corsi e ON e.id=i.edizione_id WHERE (i.persona_id,e.stagione_id) IN ((a.persona_id,a.stagione_id),(p_persona,p_stagione)))
 THEN RAISE EXCEPTION 'Dati collegati protetti: nessun trasferimento automatico' USING ERRCODE='P3903'; END IF;
 SELECT count(*) INTO n FROM public.registro_operazioni WHERE tabella='adesioni' AND record_id=p_id;
 IF n<>1 OR NOT EXISTS(SELECT 1 FROM public.registro_operazioni WHERE tabella='adesioni' AND record_id=p_id AND operazione='INSERT') THEN
  RAISE EXCEPTION 'Provenienza storica non verificabile' USING ERRCODE='P3903';
 END IF;
 PERFORM 1 FROM public.persone WHERE id=p_persona FOR KEY SHARE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'Persona non verificabile' USING ERRCODE='P3904'; END IF;
 PERFORM 1 FROM public.stagioni WHERE id=p_stagione FOR KEY SHARE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stagione non verificabile' USING ERRCODE='P3904'; END IF;
 IF EXISTS(SELECT 1 FROM public.adesioni WHERE persona_id=p_persona AND stagione_id=p_stagione AND id<>p_id) THEN
  RAISE EXCEPTION 'Adesione già esistente' USING ERRCODE='23505';
 END IF;
 IF NOT coalesce(public.is_admin(),false) THEN RAISE EXCEPTION 'Ruolo non autorizzato' USING ERRCODE='42501'; END IF;
 INSERT INTO sempl_a_private.rettifiche_adesione(adesione_id,operatore_id,persona_prima,stagione_prima,persona_dopo,stagione_dopo,revisione_prima,motivo,transazione)
 VALUES(p_id,actor,a.persona_id,a.stagione_id,p_persona,p_stagione,a.revisione_sempl,pg_catalog.btrim(p_motivo),pg_catalog.txid_current()) RETURNING id INTO audit_id;
 UPDATE public.adesioni SET persona_id=p_persona,stagione_id=p_stagione WHERE id=p_id AND revisione_sempl=p_revisione RETURNING revisione_sempl INTO new_revision;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM sempl_a_private.rettifiche_adesione WHERE id=audit_id AND applicata_il IS NOT NULL) THEN
  RAISE EXCEPTION 'Rettifica non confermata' USING ERRCODE='P3902';
 END IF;
 RETURN pg_catalog.jsonb_build_object('id',p_id,'persona_id',p_persona,'stagione_id',p_stagione,'revisione_sempl',new_revision,'rettifica_id',audit_id);
END $$;
REVOKE ALL ON FUNCTION sempl_a_private.rettifica_adesione(uuid,integer,uuid,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA sempl_a_private TO authenticated;
GRANT EXECUTE ON FUNCTION sempl_a_private.rettifica_adesione(uuid,integer,uuid,uuid,text,boolean) TO authenticated;
-- Public entry point is INVOKER, not a public security-definer endpoint.
CREATE FUNCTION public.rettifica_adesione_strutturale_sempl(p_id uuid,p_revisione integer,p_persona uuid,p_stagione uuid,p_motivo text,p_conferma boolean)
 RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT sempl_a_private.rettifica_adesione(p_id,p_revisione,p_persona,p_stagione,p_motivo,p_conferma);
$$;
REVOKE ALL ON FUNCTION public.rettifica_adesione_strutturale_sempl(uuid,integer,uuid,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.rettifica_adesione_strutturale_sempl(uuid,integer,uuid,uuid,text,boolean) TO authenticated;
