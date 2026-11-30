-- CANDIDATE ONLY: apply on disposable canonical + P322 differential database.
-- No data backfill, no changes to historical enrollment/payment rows.
BEGIN;
CREATE SCHEMA IF NOT EXISTS sesto_continuity_private;
REVOKE ALL ON SCHEMA sesto_continuity_private FROM PUBLIC,anon,authenticated;

-- Lock the edition when direct scheduling writes occur, not just via guided RPC.
CREATE FUNCTION public.cont003_guard_lesson() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_state text;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.annullata_il IS NOT NULL AND NEW.edizione_id=OLD.edizione_id
     AND NEW.inizio=OLD.inizio AND NEW.fine=OLD.fine AND NEW.piscina_id IS NOT DISTINCT FROM OLD.piscina_id THEN RETURN NEW; END IF;
  IF (NEW.edizione_id,NEW.inizio,NEW.fine,NEW.piscina_id,NEW.annullata_il)
     IS NOT DISTINCT FROM (OLD.edizione_id,OLD.inizio,OLD.fine,OLD.piscina_id,OLD.annullata_il) THEN RETURN NEW; END IF;
 END IF;
 SELECT stato INTO v_state FROM public.edizioni_corsi WHERE id=NEW.edizione_id FOR SHARE;
 IF NOT FOUND OR v_state='annullato' THEN RAISE EXCEPTION 'Edizione annullata: pianificazione non consentita' USING ERRCODE='P3801'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cont003_guard_lesson BEFORE INSERT OR UPDATE OF edizione_id,inizio,fine,piscina_id,annullata_il ON public.lezioni
FOR EACH ROW EXECUTE FUNCTION public.cont003_guard_lesson();
REVOKE ALL ON FUNCTION public.cont003_guard_lesson() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.cont003_guard_booking() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_state text;
BEGIN
 IF NEW.stato<>'confermata' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF (NEW.lezione_id,NEW.corsia_id,NEW.inizio,NEW.fine,NEW.stato) IS NOT DISTINCT FROM
     (OLD.lezione_id,OLD.corsia_id,OLD.inizio,OLD.fine,OLD.stato) THEN RETURN NEW; END IF;
 END IF;
 SELECT e.stato INTO v_state FROM public.lezioni l JOIN public.edizioni_corsi e ON e.id=l.edizione_id
 WHERE l.id=NEW.lezione_id FOR SHARE OF l,e;
 IF NOT FOUND OR v_state='annullato' THEN RAISE EXCEPTION 'Edizione annullata: prenotazione non consentita' USING ERRCODE='P3801'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cont003_guard_booking BEFORE INSERT OR UPDATE ON public.prenotazioni_corsie
FOR EACH ROW EXECUTE FUNCTION public.cont003_guard_booking();
REVOKE ALL ON FUNCTION public.cont003_guard_booking() FROM PUBLIC,anon,authenticated;

-- Serialize new financial charges with edition cancellation; leave all existing accounting intact.
CREATE FUNCTION public.cont003_guard_charge() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_state text;
BEGIN
 SELECT e.stato INTO v_state FROM public.iscrizioni_corsi i JOIN public.edizioni_corsi e ON e.id=i.edizione_id
 WHERE i.id=NEW.iscrizione_id FOR SHARE OF e,i;
 IF NOT FOUND OR v_state='annullato' THEN RAISE EXCEPTION 'Edizione annullata: nuovo addebito non consentito' USING ERRCODE='P3801'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cont003_guard_charge BEFORE INSERT ON public.addebiti_corsi
FOR EACH ROW EXECUTE FUNCTION public.cont003_guard_charge();
REVOKE ALL ON FUNCTION public.cont003_guard_charge() FROM PUBLIC,anon,authenticated;

-- CONT-009: serialize new actual equipment deliveries with course cancellation.
-- Open historical loans must remain open until actual return; do not touch them on cancellation.
CREATE FUNCTION public.cont009_guard_delivery() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_state text;
BEGIN
 IF NEW.edizione_id IS NULL OR NEW.restituita_il IS NOT NULL THEN RETURN NEW; END IF;
 SELECT stato INTO v_state FROM public.edizioni_corsi WHERE id=NEW.edizione_id FOR SHARE;
 IF NOT FOUND OR v_state='annullato' THEN RAISE EXCEPTION 'Edizione annullata: nuova consegna non consentita' USING ERRCODE='P3803'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aaa_cont009_guard_delivery BEFORE INSERT ON public.assegnazioni_attrezzature
FOR EACH ROW EXECUTE FUNCTION public.cont009_guard_delivery();
REVOKE ALL ON FUNCTION public.cont009_guard_delivery() FROM PUBLIC,anon,authenticated;

-- Lock before existing enrollment validation so it cannot read a pre-cancellation state
-- and only later wait for the edition lock in verifica_direttore.
CREATE FUNCTION public.cont003_guard_enrollment() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_state text;
BEGIN
 IF NEW.stato NOT IN ('in_attesa','iscritto') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF (NEW.edizione_id,NEW.persona_id,NEW.stato) IS NOT DISTINCT FROM
     (OLD.edizione_id,OLD.persona_id,OLD.stato) THEN RETURN NEW; END IF;
 END IF;
 SELECT stato INTO v_state FROM public.edizioni_corsi WHERE id=NEW.edizione_id FOR UPDATE;
 IF NOT FOUND OR v_state NOT IN ('programmato','attivo') THEN RAISE EXCEPTION 'Edizione non aperta' USING ERRCODE='P3413'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aab_cont003_guard_enrollment BEFORE INSERT OR UPDATE OF edizione_id,persona_id,stato ON public.iscrizioni_corsi
FOR EACH ROW EXECUTE FUNCTION public.cont003_guard_enrollment();
REVOKE ALL ON FUNCTION public.cont003_guard_enrollment() FROM PUBLIC,anon,authenticated;

-- Database-level transition: same effect from guided or advanced editor.
-- AFTER UPDATE already holds the edition row lock; lock all affected lessons first.
CREATE FUNCTION public.cont003_cancel_edition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_lesson uuid; v_lock bigint; v_cutoff timestamptz:=statement_timestamp(); v_ids uuid[]:=ARRAY[]::uuid[];
BEGIN
 IF OLD.stato='annullato' OR NEW.stato<>'annullato' THEN RETURN NEW; END IF;
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) THEN RAISE EXCEPTION 'Permessi insufficienti' USING ERRCODE='42501'; END IF;
 FOR v_lesson IN SELECT id FROM public.lezioni WHERE edizione_id=NEW.id AND annullata_il IS NULL AND fine>v_cutoff ORDER BY id FOR UPDATE LOOP
  v_ids:=array_append(v_ids,v_lesson);
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.presenze WHERE lezione_id=ANY(v_ids)) THEN
  RAISE EXCEPTION 'Lezione non terminata con presenze registrate: verificare prima di annullare il corso' USING ERRCODE='P3802';
 END IF;
 FOR v_lock IN SELECT DISTINCT pg_catalog.hashtextextended('sesto:corsia:'||corsia_id::text,0)
 FROM public.prenotazioni_corsie WHERE lezione_id=ANY(v_ids) AND stato='confermata' ORDER BY 1 LOOP
  PERFORM pg_catalog.pg_advisory_xact_lock(v_lock);
 END LOOP;
 UPDATE public.prenotazioni_corsie SET stato='annullata' WHERE lezione_id=ANY(v_ids) AND stato='confermata';
 UPDATE public.lezioni SET annullata_il=v_cutoff WHERE id=ANY(v_ids);
 RETURN NEW;
END $$;
CREATE TRIGGER cont003_cancel_edition AFTER UPDATE OF stato ON public.edizioni_corsi
FOR EACH ROW EXECUTE FUNCTION public.cont003_cancel_edition();
REVOKE ALL ON FUNCTION public.cont003_cancel_edition() FROM PUBLIC,anon,authenticated;

-- Narrow privilege boundary: staff cannot insert arbitrary notifications.
-- Private trigger function only, same transaction; existing per-lesson notifications preserved.
CREATE FUNCTION sesto_continuity_private.cont003_notify_edition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_reference text:=NEW.id::text||':corso_annullato:'||pg_catalog.gen_random_uuid()::text;
BEGIN
 IF OLD.stato='annullato' OR NEW.stato<>'annullato' THEN RETURN NEW; END IF;
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) THEN RAISE EXCEPTION 'Permessi insufficienti' USING ERRCODE='42501'; END IF;
 INSERT INTO public.notifiche(utente_id,tipo,riferimento,titolo,messaggio)
 SELECT u.utente_id,'calendario',v_reference,'Corso annullato','Il corso è stato annullato. Controlla il calendario e contatta la segreteria per eventuali quote o rimborsi.'
 FROM (
  SELECT cp.utente_id FROM public.iscrizioni_corsi i JOIN public.collegamenti_persone cp ON cp.persona_id=i.persona_id WHERE i.edizione_id=NEW.id AND i.stato IN ('in_attesa','iscritto')
  UNION SELECT cp.utente_id FROM public.assegnazioni_istruttori a JOIN public.collegamenti_persone cp ON cp.persona_id=a.persona_id WHERE a.edizione_id=NEW.id
  UNION SELECT cp.utente_id FROM public.collegamenti_persone cp WHERE cp.persona_id=NEW.direttore_id
 ) u
 ON CONFLICT(utente_id,tipo,riferimento) DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER cont003_notify_edition AFTER UPDATE OF stato ON public.edizioni_corsi
FOR EACH ROW EXECUTE FUNCTION sesto_continuity_private.cont003_notify_edition();
REVOKE ALL ON FUNCTION sesto_continuity_private.cont003_notify_edition() FROM PUBLIC,anon,authenticated;

-- CONT-006: preserve existing RPC signature, roles and output; only correct boolean.
-- Select the same latest actual document as administrative medical roster.
CREATE OR REPLACE FUNCTION public.allievi_del_mio_corso()
RETURNS TABLE(edizione_id uuid,persona_id uuid,nome text,cognome text,email text,telefono text,certificato_valido boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT DISTINCT i.edizione_id,p.id,p.nome,p.cognome,p.email,p.telefono,
  coalesce((SELECT c.stato_certificato='valido' FROM public.stato_certificati c
   WHERE c.persona_id=p.id ORDER BY (c.documento_id IS NOT NULL) DESC,c.creato_il DESC,c.id DESC LIMIT 1),false)
 FROM public.iscrizioni_corsi i JOIN public.persone p ON p.id=i.persona_id
 WHERE i.stato IN ('iscritto','concluso') AND public.is_instructor() AND public.insegna_edizione(i.edizione_id);
$$;
COMMIT;
