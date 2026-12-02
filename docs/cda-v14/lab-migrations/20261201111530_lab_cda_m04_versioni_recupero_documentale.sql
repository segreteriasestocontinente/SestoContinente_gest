BEGIN;
CREATE TABLE cda14_private.documenti_versioni (
 id uuid PRIMARY KEY,
 seduta_id uuid NOT NULL REFERENCES public.cda_sedute(id) ON DELETE RESTRICT,
 versione integer NOT NULL CHECK(versione>0),
 precedente_id uuid UNIQUE REFERENCES cda14_private.documenti_versioni(id) ON DELETE RESTRICT,
 fonte jsonb NOT NULL,
 fonte_sha256 text NOT NULL CHECK(fonte_sha256 ~ '^[0-9a-f]{64}$'),
 modello_sha256 text NOT NULL CHECK(modello_sha256 ~ '^[0-9a-f]{64}$'),
 nota_revisione text NOT NULL,
 stato text NOT NULL DEFAULT 'prenotata' CHECK(stato IN ('prenotata','verificata_lab')),
 creata_il timestamptz NOT NULL DEFAULT now(),
 verificata_il timestamptz,
 UNIQUE(seduta_id,versione),
 CHECK((versione=1)=(precedente_id IS NULL)),
 CHECK((stato='verificata_lab')=(verificata_il IS NOT NULL))
);
CREATE TABLE cda14_private.documenti_impronte (
 versione_id uuid NOT NULL REFERENCES cda14_private.documenti_versioni(id) ON DELETE RESTRICT,
 formato text NOT NULL CHECK(formato IN ('docx','pdf')),
 percorso text NOT NULL UNIQUE,
 sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 dimensione integer NOT NULL CHECK(dimensione>0 AND dimensione<=10485760),
 PRIMARY KEY(versione_id,formato),
 CHECK(percorso='cda-v14/'||versione_id::text||'/verbale.'||formato)
);
ALTER TABLE cda14_private.documenti_versioni ENABLE ROW LEVEL SECURITY;
ALTER TABLE cda14_private.documenti_impronte ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cda14_private.documenti_versioni,cda14_private.documenti_impronte FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION cda14_private.fonte_documento(p_seduta uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE s public.cda_sedute%ROWTYPE; v jsonb;
BEGIN
 SELECT * INTO STRICT s FROM public.cda_sedute WHERE id=p_seduta;
 IF s.stato<>'conclusa' THEN RAISE EXCEPTION 'Seduta non conclusa'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cda_deliberazioni WHERE seduta_id=s.id) THEN RAISE EXCEPTION 'Nessuna deliberazione'; END IF;
 IF EXISTS(SELECT 1 FROM public.cda_deliberazioni d WHERE d.seduta_id=s.id AND (d.data_delibera<>s.data_seduta OR d.regole_id<>s.regole_id OR NOT EXISTS(SELECT 1 FROM public.cda_esiti_domande e WHERE e.delibera_id=d.id))) THEN RAISE EXCEPTION 'Fonte deliberativa incoerente'; END IF;
 SELECT jsonb_build_object('schema','cda-v14-doc-source-1','seduta',to_jsonb(s),
 'deliberazioni',(SELECT jsonb_agg(jsonb_build_object('id',d.id,'data',d.data_delibera,'in_carica',d.in_carica,'presenti',d.presenti,'presenze',d.presenze_snapshot,'regole',d.regole_snapshot,'esiti',(SELECT jsonb_agg(jsonb_build_object('id',e.id,'persona_id',e.persona_id,'nome',concat_ws(' ',p.nome,p.cognome),'presentata_il',e.presentata_il,'esito',e.esito,'motivazione',e.motivazione,'favorevoli',e.favorevoli,'contrari',e.contrari,'astenuti',e.astenuti,'voti',e.voti,'qualifica_id',e.qualifica_id,'efficacia',CASE WHEN e.esito='ammessa' THEN d.data_delibera END) ORDER BY e.id) FROM public.cda_esiti_domande e JOIN public.persone p ON p.id=e.persona_id WHERE e.delibera_id=d.id)) ORDER BY d.registrata_il,d.id) FROM public.cda_deliberazioni d WHERE d.seduta_id=s.id)) INTO v;
 RETURN v;
END $f$;
CREATE FUNCTION cda14_private.prenota_documento(p_id uuid,p_seduta uuid,p_modello text,p_precedente uuid DEFAULT NULL,p_nota text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE v cda14_private.documenti_versioni%ROWTYPE; prior cda14_private.documenti_versioni%ROWTYPE; fonte jsonb; h text;
BEGIN
 IF p_id IS NULL OR p_seduta IS NULL OR p_modello IS NULL OR p_modello !~ '^[0-9a-f]{64}$' OR p_nota IS NULL OR length(p_nota)>2000 THEN RAISE EXCEPTION 'Parametri documento non validi'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 SELECT * INTO v FROM cda14_private.documenti_versioni WHERE id=p_id;
 IF FOUND THEN
  IF (v.seduta_id,v.modello_sha256,v.precedente_id,v.nota_revisione) IS DISTINCT FROM (p_seduta,p_modello,p_precedente,p_nota) THEN RAISE EXCEPTION 'Chiave documento in conflitto'; END IF;
  RETURN to_jsonb(v);
 END IF;
 PERFORM 1 FROM public.cda_sedute WHERE id=p_seduta FOR UPDATE;
 SELECT * INTO prior FROM cda14_private.documenti_versioni WHERE seduta_id=p_seduta ORDER BY versione DESC LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF prior.id IS DISTINCT FROM p_precedente OR prior.stato<>'verificata_lab' OR length(btrim(p_nota))=0 THEN RAISE EXCEPTION 'Revisione non consentita'; END IF;
 ELSE
  IF p_precedente IS NOT NULL THEN RAISE EXCEPTION 'Versione precedente inesistente'; END IF;
 END IF;
 fonte:=cda14_private.fonte_documento(p_seduta);
 h:=encode(sha256(convert_to(fonte::text,'UTF8')),'hex');
 IF prior.id IS NOT NULL AND prior.fonte_sha256<>h THEN RAISE EXCEPTION 'Fonte modificata: rettifica deliberativa separata'; END IF;
 INSERT INTO cda14_private.documenti_versioni(id,seduta_id,versione,precedente_id,fonte,fonte_sha256,modello_sha256,nota_revisione) VALUES(p_id,p_seduta,coalesce(prior.versione,0)+1,p_precedente,fonte,h,p_modello,p_nota) RETURNING * INTO v;
 RETURN to_jsonb(v);
END $f$;
CREATE FUNCTION cda14_private.registra_impronta_lab(p_id uuid,p_formato text,p_bytes bytea,p_atteso text) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE v cda14_private.documenti_versioni%ROWTYPE; f cda14_private.documenti_impronte%ROWTYPE; h text;
BEGIN
 IF p_formato IS NULL OR p_formato NOT IN ('docx','pdf') OR p_bytes IS NULL OR octet_length(p_bytes) NOT BETWEEN 1 AND 10485760 OR (p_formato='docx' AND octet_length(p_bytes)>3145728) THEN RAISE EXCEPTION 'File non valido'; END IF;
 h:=encode(sha256(p_bytes),'hex');
 IF h IS DISTINCT FROM p_atteso THEN RAISE EXCEPTION 'SHA-256 non corrispondente'; END IF;
 SELECT * INTO STRICT v FROM cda14_private.documenti_versioni WHERE id=p_id FOR UPDATE;
 SELECT * INTO f FROM cda14_private.documenti_impronte WHERE versione_id=p_id AND formato=p_formato;
 IF FOUND THEN
  IF f.sha256<>h OR f.dimensione<>octet_length(p_bytes) THEN RAISE EXCEPTION 'Byte differenti per versione esistente'; END IF;
  RETURN h;
 END IF;
 IF v.stato<>'prenotata' THEN RAISE EXCEPTION 'Versione immutabile'; END IF;
 INSERT INTO cda14_private.documenti_impronte VALUES(p_id,p_formato,'cda-v14/'||p_id::text||'/verbale.'||p_formato,h,octet_length(p_bytes));
 RETURN h;
END $f$;
CREATE FUNCTION cda14_private.conferma_documento_lab(p_id uuid,p_docx bytea,p_pdf bytea) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE v cda14_private.documenti_versioni%ROWTYPE; h text;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 SELECT * INTO STRICT v FROM cda14_private.documenti_versioni WHERE id=p_id FOR UPDATE;
 IF (SELECT count(*) FROM cda14_private.documenti_impronte WHERE versione_id=p_id)<>2 THEN RAISE EXCEPTION 'Coppia documentale incompleta'; END IF;
 IF p_docx IS NULL OR p_pdf IS NULL OR NOT EXISTS(SELECT 1 FROM cda14_private.documenti_impronte WHERE versione_id=p_id AND formato='docx' AND sha256=encode(sha256(p_docx),'hex') AND dimensione=octet_length(p_docx)) OR NOT EXISTS(SELECT 1 FROM cda14_private.documenti_impronte WHERE versione_id=p_id AND formato='pdf' AND sha256=encode(sha256(p_pdf),'hex') AND dimensione=octet_length(p_pdf)) THEN RAISE EXCEPTION 'Coppia documentale alterata'; END IF;
 IF v.stato='verificata_lab' THEN RETURN p_id; END IF;
 h:=encode(sha256(convert_to(cda14_private.fonte_documento(v.seduta_id)::text,'UTF8')),'hex');
 IF h<>v.fonte_sha256 THEN RAISE EXCEPTION 'Fonte deliberativa modificata durante generazione'; END IF;
 UPDATE cda14_private.documenti_versioni SET stato='verificata_lab',verificata_il=now() WHERE id=p_id;
 RETURN p_id;
END $f$;
REVOKE ALL ON FUNCTION cda14_private.fonte_documento(uuid),cda14_private.prenota_documento(uuid,uuid,text,uuid,text),cda14_private.registra_impronta_lab(uuid,text,bytea,text),cda14_private.conferma_documento_lab(uuid,bytea,bytea) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;