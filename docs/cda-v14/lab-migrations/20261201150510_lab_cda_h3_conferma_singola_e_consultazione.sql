BEGIN;
CREATE TABLE cda14_private.piani_conferma_singola(
 versione_id uuid PRIMARY KEY REFERENCES cda14_private.documenti_versioni(id),
 presidente_seduta uuid NOT NULL REFERENCES public.persone(id),
 segretario_seduta uuid NOT NULL REFERENCES public.persone(id),
 pdf_sha256 text NOT NULL CHECK(pdf_sha256 ~ '^[0-9a-f]{64}$'),
 fonte_sha256 text NOT NULL CHECK(fonte_sha256 ~ '^[0-9a-f]{64}$'),
 conferme_richieste smallint NOT NULL DEFAULT 1 CHECK(conferme_richieste=1),
 mfa_aggiuntiva boolean NOT NULL DEFAULT false CHECK(NOT mfa_aggiuntiva),
 stato text NOT NULL DEFAULT 'bloccato' CHECK(stato='bloccato')
);
CREATE FUNCTION cda14_private.prepara_conferma_singola(p_versione uuid,p_pdf bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE v cda14_private.documenti_versioni%ROWTYPE; f cda14_private.documenti_impronte%ROWTYPE; d jsonb; pr uuid; sg uuid; pr0 uuid; sg0 uuid; piano cda14_private.piani_conferma_singola%ROWTYPE;
BEGIN
 IF p_pdf IS NULL OR octet_length(p_pdf) NOT BETWEEN 1 AND 10485760 THEN RAISE EXCEPTION 'PDF non valido'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 SELECT * INTO STRICT v FROM cda14_private.documenti_versioni WHERE id=p_versione FOR UPDATE;
 IF v.stato<>'verificata_lab' OR v.verificata_il IS NULL OR EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione) OR v.fonte_sha256<>encode(sha256(convert_to(v.fonte::text,'UTF8')),'hex') THEN RAISE EXCEPTION 'Versione non corrente o non verificata'; END IF;
 SELECT * INTO STRICT f FROM cda14_private.documenti_impronte WHERE versione_id=v.id AND formato='pdf';
 IF f.sha256<>encode(sha256(p_pdf),'hex') OR f.dimensione<>octet_length(p_pdf) OR (SELECT count(*) FROM cda14_private.documenti_impronte WHERE versione_id=v.id)<>2 THEN RAISE EXCEPTION 'Impronta o coppia documentale non valida'; END IF;
 IF jsonb_typeof(v.fonte->'deliberazioni') IS DISTINCT FROM 'array' OR jsonb_array_length(v.fonte->'deliberazioni')=0 THEN RAISE EXCEPTION 'Snapshot mancante'; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(v.fonte->'deliberazioni') LOOP
 SELECT (x->>'persona_id')::uuid INTO STRICT pr FROM jsonb_array_elements(d->'presenze') x WHERE x->>'presiede'='true' AND x->>'presenza'='presente' AND x->>'diritto_voto'='true';
 SELECT (x->>'persona_id')::uuid INTO STRICT sg FROM jsonb_array_elements(d->'presenze') x WHERE x->>'verbalizza'='true' AND x->>'presenza'='presente';
 IF pr IS NULL OR sg IS NULL THEN RAISE EXCEPTION 'Cariche mancanti'; END IF;
 IF pr0 IS NULL THEN pr0:=pr; sg0:=sg; ELSIF (pr0,sg0) IS DISTINCT FROM (pr,sg) THEN RAISE EXCEPTION 'Cariche discordanti: verifica necessaria'; END IF;
 END LOOP;
 INSERT INTO cda14_private.piani_conferma_singola(versione_id,presidente_seduta,segretario_seduta,pdf_sha256,fonte_sha256) VALUES(v.id,pr0,sg0,f.sha256,v.fonte_sha256) ON CONFLICT(versione_id) DO NOTHING;
 SELECT * INTO STRICT piano FROM cda14_private.piani_conferma_singola WHERE versione_id=v.id;
 IF (piano.presidente_seduta,piano.segretario_seduta,piano.pdf_sha256,piano.fonte_sha256) IS DISTINCT FROM (pr0,sg0,f.sha256,v.fonte_sha256) THEN RAISE EXCEPTION 'Piano incompatibile'; END IF;
 RETURN to_jsonb(piano);
END $f$;
CREATE FUNCTION cda14_private.candidato_conferma_singola(p_versione uuid,p_hash text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 SELECT coalesce(public.account_corrente_abilitato() AND EXISTS(
 SELECT 1 FROM cda14_private.piani_conferma_singola p JOIN cda14_private.documenti_versioni v ON v.id=p.versione_id
 JOIN cda14_private.documenti_impronte f ON f.versione_id=v.id AND f.formato='pdf'
 JOIN public.collegamenti_persone c ON c.utente_id=auth.uid() AND c.relazione='titolare' AND c.persona_id IN (p.presidente_seduta,p.segretario_seduta)
 WHERE p.versione_id=p_versione AND p.pdf_sha256=p_hash AND p.pdf_sha256=f.sha256 AND v.stato='verificata_lab' AND p.fonte_sha256=v.fonte_sha256 AND v.fonte_sha256=encode(sha256(convert_to(v.fonte::text,'UTF8')),'hex')
 AND NOT EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione)),false)
$f$;
CREATE FUNCTION cda14_private.puo_confermare_ufficialmente(uuid,text) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$ SELECT false $f$;
CREATE OR REPLACE FUNCTION cda14_private.prepara_sottoscrizioni(p_versione uuid,p_pdf bytea) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$ BEGIN RAISE EXCEPTION 'Procedura a due firme superata da G01'; END $f$;
CREATE OR REPLACE FUNCTION cda14_private.candidato_firmatario(p_versione uuid,p_ruolo text,p_pdf_sha256 text) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$ SELECT false $f$;
CREATE FUNCTION cda14_private.rappresenta_persona(p_persona uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 SELECT coalesce(public.account_corrente_abilitato() AND EXISTS(
 SELECT 1 FROM public.collegamenti_persone c JOIN public.persone p ON p.id=c.persona_id
 WHERE c.utente_id=auth.uid() AND c.persona_id=p_persona AND (c.relazione='titolare' OR (c.relazione='tutore' AND p.data_nascita BETWEEN ((now() AT TIME ZONE 'Europe/Rome')::date-interval '18 years'+interval '1 day')::date AND (now() AT TIME ZONE 'Europe/Rome')::date AND EXISTS(
 SELECT 1 FROM public.relazioni_tutori rt JOIN public.collegamenti_persone g ON g.persona_id=rt.tutore_id AND g.utente_id=auth.uid() AND g.relazione='titolare' WHERE rt.minore_id=p.id
 )))),false)
$f$;
CREATE OR REPLACE FUNCTION cda14_private.titolo_consultazione_cda() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM public.qualifiche_associative q WHERE (q.ammessa_il<=(now() AT TIME ZONE 'Europe/Rome')::date OR (q.ammessa_il IS NULL AND q.origine='storica_documentata')) AND (q.cessata_il IS NULL OR q.cessata_il>(now() AT TIME ZONE 'Europe/Rome')::date) AND cda14_private.rappresenta_persona(q.persona_id))
$f$;
CREATE TABLE cda14_private.copie_consultabili_lab(
 versione_id uuid PRIMARY KEY REFERENCES cda14_private.piani_conferma_singola(versione_id),
 originale_sha256 text NOT NULL CHECK(originale_sha256 ~ '^[0-9a-f]{64}$'),
 copia_sha256 text NOT NULL CHECK(copia_sha256 ~ '^[0-9a-f]{64}$'),
 oscuramenti boolean NOT NULL, motivazione text, stato text NOT NULL DEFAULT 'bloccato' CHECK(stato='bloccato'),
 CHECK((NOT oscuramenti AND copia_sha256=originale_sha256 AND motivazione IS NULL) OR (oscuramenti AND copia_sha256<>originale_sha256 AND nullif(btrim(motivazione),'') IS NOT NULL))
);
CREATE FUNCTION cda14_private.prepara_copia_consultabile(p_versione uuid,p_bytes bytea,p_oscuramenti boolean,p_motivo text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE h text; o text;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 IF p_bytes IS NULL OR octet_length(p_bytes) NOT BETWEEN 1 AND 10485760 THEN RAISE EXCEPTION 'Copia non valida'; END IF;
 SELECT p.pdf_sha256 INTO STRICT o FROM cda14_private.piani_conferma_singola p JOIN cda14_private.documenti_versioni v ON v.id=p.versione_id WHERE p.versione_id=p_versione AND v.stato='verificata_lab' AND NOT EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione);
 h:=encode(sha256(p_bytes),'hex');
 INSERT INTO cda14_private.copie_consultabili_lab VALUES(p_versione,o,h,p_oscuramenti,p_motivo,'bloccato') ON CONFLICT DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM cda14_private.copie_consultabili_lab c WHERE c.versione_id=p_versione AND (c.originale_sha256,c.copia_sha256,c.oscuramenti,c.motivazione) IS NOT DISTINCT FROM (o,h,p_oscuramenti,p_motivo)) THEN RAISE EXCEPTION 'Copia incompatibile'; END IF;
END $f$;
ALTER TABLE cda14_private.piani_conferma_singola ENABLE ROW LEVEL SECURITY;
ALTER TABLE cda14_private.copie_consultabili_lab ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER cda14_arresto_h3 BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.piani_conferma_singola FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_h3 BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.copie_consultabili_lab FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
REVOKE ALL ON cda14_private.piani_conferma_singola,cda14_private.copie_consultabili_lab FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION cda14_private.prepara_conferma_singola(uuid,bytea),cda14_private.candidato_conferma_singola(uuid,text),cda14_private.puo_confermare_ufficialmente(uuid,text),cda14_private.rappresenta_persona(uuid),cda14_private.prepara_copia_consultabile(uuid,bytea,boolean,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;