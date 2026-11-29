-- Isolated candidate: do not infer identity or merge by name alone.
BEGIN;
CREATE FUNCTION public.impedisci_identita_incompleta_duplicata_p0()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE n text; c text; e text; k text;
BEGIN
 n:=lower(regexp_replace(btrim(NEW.nome),'[[:space:]]+',' ','g'));
 c:=lower(regexp_replace(btrim(NEW.cognome),'[[:space:]]+',' ','g'));
 e:=nullif(lower(btrim(NEW.email)),'');
 IF TG_OP='UPDATE' AND (OLD.nome,OLD.cognome,OLD.data_nascita,OLD.email,OLD.codice_fiscale)
  IS NOT DISTINCT FROM (NEW.nome,NEW.cognome,NEW.data_nascita,NEW.email,NEW.codice_fiscale) THEN RETURN NEW; END IF;
 -- Lock all possible matching keys in a consistent order, including for
 -- records with CF. Under READ COMMITTED, a later check sees the prior commit.
 FOR k IN SELECT DISTINCT v FROM unnest(ARRAY[
   CASE WHEN NEW.data_nascita IS NOT NULL THEN 'p0:dob:'||jsonb_build_array(n,c,NEW.data_nascita)::text END,
   CASE WHEN e IS NOT NULL THEN 'p0:email:'||jsonb_build_array(n,c,e)::text END
 ]) AS q(v) WHERE v IS NOT NULL ORDER BY v
 LOOP PERFORM pg_advisory_xact_lock(hashtextextended(k,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM public.persone p
  WHERE p.id IS DISTINCT FROM NEW.id
   AND (nullif(btrim(NEW.codice_fiscale),'') IS NULL OR nullif(btrim(p.codice_fiscale),'') IS NULL)
   AND lower(regexp_replace(btrim(p.nome),'[[:space:]]+',' ','g'))=n
   AND lower(regexp_replace(btrim(p.cognome),'[[:space:]]+',' ','g'))=c
   AND ((NEW.data_nascita IS NOT NULL AND p.data_nascita=NEW.data_nascita)
      OR (e IS NOT NULL AND lower(btrim(p.email))=e
        AND (NEW.data_nascita IS NULL OR p.data_nascita IS NULL OR p.data_nascita=NEW.data_nascita))))
 THEN RAISE EXCEPTION 'Identità incompleta potenzialmente già presente' USING ERRCODE='P3512'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.impedisci_identita_incompleta_duplicata_p0() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER identita_incompleta_p0 BEFORE INSERT OR UPDATE OF nome,cognome,data_nascita,email,codice_fiscale ON public.persone
 FOR EACH ROW EXECUTE FUNCTION public.impedisci_identita_incompleta_duplicata_p0();
COMMIT;
-- A homonym or a verified omocodia with a distinct official CF remains possible.
-- Missing CF, birth date and email together cannot identify a person reliably.
