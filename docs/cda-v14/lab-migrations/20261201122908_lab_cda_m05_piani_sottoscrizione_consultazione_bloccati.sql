BEGIN;
CREATE TABLE cda14_private.piani_sottoscrizione (
 versione_id uuid PRIMARY KEY REFERENCES cda14_private.documenti_versioni(id) ON DELETE RESTRICT,
 presidente_seduta uuid NOT NULL REFERENCES public.persone(id) ON DELETE RESTRICT,
 segretario_seduta uuid NOT NULL REFERENCES public.persone(id) ON DELETE RESTRICT,
 pdf_sha256 text NOT NULL CHECK(pdf_sha256 ~ '^[0-9a-f]{64}$'),
 fonte_sha256 text NOT NULL CHECK(fonte_sha256 ~ '^[0-9a-f]{64}$'),
 stato text NOT NULL DEFAULT 'bloccato' CHECK(stato='bloccato'),
 predisposto_il timestamptz NOT NULL DEFAULT now(),
 CHECK(presidente_seduta<>segretario_seduta)
);
CREATE TABLE cda14_private.piani_consultazione (
 versione_id uuid PRIMARY KEY REFERENCES cda14_private.piani_sottoscrizione(versione_id) ON DELETE RESTRICT,
 destinatari text NOT NULL DEFAULT 'associati' CHECK(destinatari='associati'),
 stato text NOT NULL DEFAULT 'bloccato' CHECK(stato='bloccato'),
 predisposto_il timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cda14_private.piani_sottoscrizione ENABLE ROW LEVEL SECURITY;
ALTER TABLE cda14_private.piani_consultazione ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cda14_private.piani_sottoscrizione,cda14_private.piani_consultazione FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION cda14_private.prepara_sottoscrizioni(p_versione uuid,p_pdf bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE v cda14_private.documenti_versioni%ROWTYPE; f cda14_private.documenti_impronte%ROWTYPE; piano cda14_private.piani_sottoscrizione%ROWTYPE;
 d jsonb; pr uuid; sg uuid; pr0 uuid; sg0 uuid; n integer;
BEGIN
 IF p_versione IS NULL OR p_pdf IS NULL OR octet_length(p_pdf) NOT BETWEEN 1 AND 10485760 THEN RAISE EXCEPTION 'Parametri documento non validi'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 SELECT * INTO STRICT v FROM cda14_private.documenti_versioni WHERE id=p_versione FOR UPDATE;
 IF v.stato<>'verificata_lab' OR v.verificata_il IS NULL OR EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione) THEN RAISE EXCEPTION 'Versione non corrente o non verificata'; END IF;
 IF v.fonte_sha256<>encode(sha256(convert_to(v.fonte::text,'UTF8')),'hex') THEN RAISE EXCEPTION 'Fonte documentale alterata'; END IF;
 IF (SELECT count(*) FROM cda14_private.documenti_impronte WHERE versione_id=v.id)<>2 THEN RAISE EXCEPTION 'Coppia documentale incompleta'; END IF;
 SELECT * INTO STRICT f FROM cda14_private.documenti_impronte WHERE versione_id=v.id AND formato='pdf';
 IF f.sha256<>encode(sha256(p_pdf),'hex') OR f.dimensione<>octet_length(p_pdf) THEN RAISE EXCEPTION 'PDF diverso dalla versione verificata'; END IF;
 IF jsonb_typeof(v.fonte->'deliberazioni') IS DISTINCT FROM 'array' OR jsonb_array_length(v.fonte->'deliberazioni')=0 THEN RAISE EXCEPTION 'Snapshot deliberativo mancante'; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(v.fonte->'deliberazioni') LOOP
  IF jsonb_typeof(d->'presenze') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Snapshot presenze mancante'; END IF;
  SELECT count(*) INTO n FROM jsonb_array_elements(d->'presenze') p WHERE p->>'presiede'='true';
  IF n<>1 THEN RAISE EXCEPTION 'Presidente della seduta non univoco'; END IF;
  SELECT (p->>'persona_id')::uuid INTO STRICT pr FROM jsonb_array_elements(d->'presenze') p WHERE p->>'presiede'='true' AND p->>'presenza'='presente' AND p->>'diritto_voto'='true';
  SELECT count(*) INTO n FROM jsonb_array_elements(d->'presenze') p WHERE p->>'verbalizza'='true';
  IF n<>1 THEN RAISE EXCEPTION 'Segretario della seduta non univoco'; END IF;
  SELECT (p->>'persona_id')::uuid INTO STRICT sg FROM jsonb_array_elements(d->'presenze') p WHERE p->>'verbalizza'='true' AND p->>'presenza'='presente';
  IF pr IS NULL OR sg IS NULL OR pr=sg THEN RAISE EXCEPTION 'Due firmatari distinti necessari'; END IF;
  IF pr0 IS NULL THEN pr0:=pr; sg0:=sg; ELSIF (pr0,sg0) IS DISTINCT FROM (pr,sg) THEN RAISE EXCEPTION 'Firmatari discordanti nella seduta: verifica necessaria'; END IF;
 END LOOP;
 SELECT * INTO piano FROM cda14_private.piani_sottoscrizione WHERE versione_id=v.id;
 IF FOUND THEN
  IF (piano.presidente_seduta,piano.segretario_seduta,piano.pdf_sha256,piano.fonte_sha256) IS DISTINCT FROM (pr0,sg0,f.sha256,v.fonte_sha256) THEN RAISE EXCEPTION 'Piano incompatibile con la versione'; END IF;
  RETURN to_jsonb(piano);
 END IF;
 INSERT INTO cda14_private.piani_sottoscrizione(versione_id,presidente_seduta,segretario_seduta,pdf_sha256,fonte_sha256) VALUES(v.id,pr0,sg0,f.sha256,v.fonte_sha256) RETURNING * INTO piano;
 INSERT INTO cda14_private.piani_consultazione(versione_id) VALUES(v.id);
 RETURN to_jsonb(piano);
END $f$;

-- Checks candidate identity, not a signature, and never authorizes signing.
CREATE FUNCTION cda14_private.candidato_firmatario(p_versione uuid,p_ruolo text,p_pdf_sha256 text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 SELECT coalesce(public.account_corrente_abilitato() AND EXISTS(
 SELECT 1 FROM cda14_private.piani_sottoscrizione p
 JOIN cda14_private.documenti_versioni v ON v.id=p.versione_id
 JOIN cda14_private.documenti_impronte f ON f.versione_id=v.id AND f.formato='pdf'
 JOIN public.collegamenti_persone c ON c.utente_id=auth.uid() AND c.relazione='titolare'
 AND c.persona_id=CASE p_ruolo WHEN 'presidente_seduta' THEN p.presidente_seduta WHEN 'segretario_seduta' THEN p.segretario_seduta END
 WHERE p.versione_id=p_versione AND v.stato='verificata_lab'
 AND p.pdf_sha256=p_pdf_sha256 AND f.sha256=p.pdf_sha256
 AND v.fonte_sha256=p.fonte_sha256 AND v.fonte_sha256=encode(sha256(convert_to(v.fonte::text,'UTF8')),'hex')
 AND NOT EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione)
 ),false)
$f$;

-- Membership candidate check, independent of seasonal dues, FIPSAS or app role.
-- Tutor association allowed only on existing staff-managed relation and known minor age.
CREATE FUNCTION cda14_private.titolo_consultazione_cda() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 SELECT coalesce(public.account_corrente_abilitato() AND EXISTS(
 SELECT 1 FROM public.collegamenti_persone c JOIN public.qualifiche_associative q ON q.persona_id=c.persona_id JOIN public.persone p ON p.id=c.persona_id
 WHERE c.utente_id=auth.uid()
 AND (q.ammessa_il<=(now() AT TIME ZONE 'Europe/Rome')::date OR (q.ammessa_il IS NULL AND q.origine='storica_documentata'))
 AND (q.cessata_il IS NULL OR q.cessata_il>(now() AT TIME ZONE 'Europe/Rome')::date)
 AND (c.relazione='titolare' OR (c.relazione='tutore' AND p.data_nascita IS NOT NULL AND p.data_nascita<=(now() AT TIME ZONE 'Europe/Rome')::date AND p.data_nascita>((now() AT TIME ZONE 'Europe/Rome')::date-interval '18 years')::date))
 ),false)
$f$;
-- No production API, no signing, no publication, no download. Explicit hard gate;
-- future release must replace these functions through separately authorized migration.
CREATE FUNCTION cda14_private.puo_sottoscrivere_cda(p_versione uuid,p_ruolo text,p_pdf_sha256 text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$ SELECT false $f$;
CREATE FUNCTION cda14_private.puo_consultare_cda(p_versione uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$ SELECT false $f$;
REVOKE ALL ON FUNCTION cda14_private.prepara_sottoscrizioni(uuid,bytea),cda14_private.candidato_firmatario(uuid,text,text),cda14_private.titolo_consultazione_cda(),cda14_private.puo_sottoscrivere_cda(uuid,text,text),cda14_private.puo_consultare_cda(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;