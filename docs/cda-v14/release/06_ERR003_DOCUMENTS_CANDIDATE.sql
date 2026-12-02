-- Additive versioned renderer candidate: no backfill of old decisions or files.
BEGIN;
ALTER TABLE public.cda_esiti_domande ADD COLUMN anagrafica_snapshot jsonb CHECK(anagrafica_snapshot IS NULL OR jsonb_typeof(anagrafica_snapshot)='object');
CREATE FUNCTION cda14_private.err003_snapshot_anagrafica() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $s$
DECLARE p public.persone%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.anagrafica_snapshot IS DISTINCT FROM OLD.anagrafica_snapshot OR NEW.nominativo_snapshot IS DISTINCT FROM OLD.nominativo_snapshot THEN RAISE EXCEPTION 'Snapshot anagrafico immutabile'; END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO STRICT p FROM public.persone WHERE id=NEW.persona_id FOR SHARE;
 NEW.anagrafica_snapshot:=jsonb_build_object('data_nascita',p.data_nascita,'luogo_nascita',p.luogo_nascita,'codice_fiscale',p.codice_fiscale,'indirizzo',p.indirizzo,'cap',p.cap,'comune',p.comune);
 RETURN NEW;
END $s$;
REVOKE ALL ON FUNCTION cda14_private.err003_snapshot_anagrafica() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER err003_snapshot_anagrafica BEFORE INSERT OR UPDATE OF anagrafica_snapshot,nominativo_snapshot ON public.cda_esiti_domande FOR EACH ROW EXECUTE FUNCTION cda14_private.err003_snapshot_anagrafica();
DO $guard$ BEGIN
 IF (SELECT prosrc FROM pg_catalog.pg_proc WHERE oid='cda14_private.fonte_documento(uuid)'::regprocedure) IS DISTINCT FROM $origsource$
DECLARE s public.cda_sedute%ROWTYPE; v jsonb;
BEGIN
 SELECT * INTO STRICT s FROM public.cda_sedute WHERE id=p_seduta;
 IF s.stato<>'conclusa' THEN RAISE EXCEPTION 'Seduta non conclusa'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cda_deliberazioni WHERE seduta_id=s.id) THEN RAISE EXCEPTION 'Nessuna deliberazione'; END IF;
 IF EXISTS(SELECT 1 FROM public.cda_deliberazioni d WHERE d.seduta_id=s.id AND (d.data_delibera<>s.data_seduta OR d.regole_id<>s.regole_id OR NOT EXISTS(SELECT 1 FROM public.cda_esiti_domande e WHERE e.delibera_id=d.id))) THEN RAISE EXCEPTION 'Fonte deliberativa incoerente'; END IF;
 SELECT jsonb_build_object('schema','cda-v14-doc-source-1','seduta',to_jsonb(s),
 'deliberazioni',(SELECT jsonb_agg(jsonb_build_object('id',d.id,'data',d.data_delibera,'in_carica',d.in_carica,'presenti',d.presenti,'presenze',d.presenze_snapshot,'regole',d.regole_snapshot,'esiti',(SELECT jsonb_agg(jsonb_build_object('id',e.id,'persona_id',e.persona_id,'nome',e.nominativo_snapshot,'presentata_il',e.presentata_il,'esito',e.esito,'motivazione',e.motivazione,'favorevoli',e.favorevoli,'contrari',e.contrari,'astenuti',e.astenuti,'voti',e.voti,'qualifica_id',e.qualifica_id,'efficacia',CASE WHEN e.esito='ammessa' THEN d.data_delibera END) ORDER BY e.id) FROM public.cda_esiti_domande e WHERE e.delibera_id=d.id)) ORDER BY d.registrata_il,d.id) FROM public.cda_deliberazioni d WHERE d.seduta_id=s.id)) INTO v;
 RETURN v;
END $origsource$ THEN RAISE EXCEPTION 'Definizione CdA concorrente: cda14_private.fonte_documento(uuid)'; END IF;
END $guard$;
DO $guard$ BEGIN
 IF (SELECT prosrc FROM pg_catalog.pg_proc WHERE oid='cda14_private.beta_documenti_authenticated(text,jsonb)'::regprocedure) IS DISTINCT FROM $origdoc$
DECLARE v_scope jsonb; staff boolean; membro boolean; v_actor uuid:=auth.uid(); v_session uuid; v_id uuid; v_seduta uuid; v_versione cda14_private.documenti_versioni%ROWTYPE; v_plan cda14_private.piani_conferma_singola%ROWTYPE; v_copy cda14_private.copie_beta%ROWTYPE; v_file cda14_private.file_beta%ROWTYPE; v_key bytea; v_pdf bytea; v_docx bytea; v_pdf_hash text; v_docx_hash text; v_copy_hash text; v_proof text; v_reason text; v_redacted boolean; v_people uuid[]; v_rows jsonb; v_page integer; v_size bigint; v_fmt text; v_current boolean;
BEGIN
 IF jsonb_typeof(p_args) IS DISTINCT FROM 'object' OR length(p_args::text)>3000000 OR p_op IS NULL THEN RAISE EXCEPTION 'Argomenti non validi'; END IF;
 v_scope:=cda14_private.beta_authenticated('scope','{}'::jsonb);
 staff:=v_scope->>'staff'='true'; membro:=v_scope->>'associato'='true';
 v_session:=(auth.jwt()->>'session_id')::uuid;
 IF v_actor IS NULL OR v_session IS NULL THEN RAISE EXCEPTION 'Sessione non valida' USING ERRCODE='42501'; END IF;
 v_page:=coalesce((p_args->>'page')::integer,1);
 IF v_page NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Pagina non valida'; END IF;
 IF p_op='status' THEN
  RETURN jsonb_build_object('renderer_configurato',EXISTS(SELECT 1 FROM cda14_private.renderer_key_beta WHERE id),'staff',staff,'associato',membro);
 ELSIF p_op='versioni' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
   SELECT v.id versione_id,v.seduta_id,v.versione,v.stato,v.precedente_id,v.nota_revisione,v.fonte_sha256,v.modello_sha256,p.pdf_sha256,
    c.confermata_il,cp.sha256 copia_sha256,cp.oscurata,cp.motivo,b.pubblicata_il
   FROM cda14_private.documenti_versioni v LEFT JOIN cda14_private.piani_conferma_singola p ON p.versione_id=v.id
   LEFT JOIN cda14_private.conferme_beta c ON c.versione_id=v.id LEFT JOIN cda14_private.copie_beta cp ON cp.versione_id=v.id LEFT JOIN cda14_private.pubblicazioni_beta b ON b.versione_id=v.id
   WHERE v.seduta_id=(p_args->>'id')::uuid ORDER BY v.versione DESC OFFSET (v_page-1)*25 LIMIT 26) x;
 ELSIF p_op='candidature' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
   SELECT v.id versione_id,v.versione,s.data_seduta,s.numero_progressivo,s.anno,p.pdf_sha256,
    cda14_private.candidato_conferma_singola(v.id,p.pdf_sha256) candidato,c.confermata_il
   FROM cda14_private.documenti_versioni v JOIN cda14_private.piani_conferma_singola p ON p.versione_id=v.id JOIN public.cda_sedute s ON s.id=v.seduta_id
   LEFT JOIN cda14_private.conferme_beta c ON c.versione_id=v.id
   WHERE (staff OR cda14_private.candidato_conferma_singola(v.id,p.pdf_sha256))
    AND EXISTS(SELECT 1 FROM cda14_private.file_beta f WHERE f.versione_id=v.id AND f.formato='pdf' AND f.sha256=p.pdf_sha256)
    AND NOT EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione)
   ORDER BY s.data_seduta DESC,v.id OFFSET (v_page-1)*25 LIMIT 26) x;
 ELSIF p_op='archivio' THEN
  IF NOT (staff OR membro) THEN RAISE EXCEPTION 'Titolo di consultazione non verificato' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
   SELECT v.id versione_id,v.versione,s.data_seduta,s.numero_progressivo,s.anno,b.copia_sha256,b.pubblicata_il,c.confermata_il,cp.oscurata,
   EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione) sostituita
   FROM cda14_private.pubblicazioni_beta b JOIN cda14_private.copie_beta cp ON cp.versione_id=b.versione_id AND cp.sha256=b.copia_sha256 JOIN cda14_private.documenti_versioni v ON v.id=b.versione_id
   JOIN cda14_private.conferme_beta c ON c.versione_id=v.id JOIN public.cda_sedute s ON s.id=v.seduta_id
   ORDER BY s.data_seduta DESC,v.versione DESC,v.id OFFSET (v_page-1)*25 LIMIT 26) x;
 ELSIF p_op='fonte_versione' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT * INTO STRICT v_versione FROM cda14_private.documenti_versioni WHERE id=(p_args->>'id')::uuid;
  RETURN to_jsonb(v_versione);
 ELSIF p_op='leggi_originale' THEN
  v_id:=(p_args->>'id')::uuid;v_fmt:=p_args->>'formato';
  IF v_fmt IS NULL OR v_fmt NOT IN ('pdf','docx') THEN RAISE EXCEPTION 'Formato non valido'; END IF;
  SELECT * INTO STRICT v_file FROM cda14_private.file_beta WHERE versione_id=v_id AND formato=v_fmt;
  IF NOT staff AND (v_fmt<>'pdf' OR NOT cda14_private.candidato_conferma_singola(v_id,v_file.sha256)) THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('bytes',encode(v_file.bytes,'base64'),'sha256',v_file.sha256,'formato',v_file.formato);
 ELSIF p_op IN ('leggi_copia','leggi_copia_preparata') THEN
  IF p_op='leggi_copia_preparata' AND NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  IF p_op='leggi_copia' AND NOT (staff OR membro) THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT * INTO STRICT v_copy FROM cda14_private.copie_beta WHERE versione_id=(p_args->>'id')::uuid;
  IF p_op='leggi_copia' AND NOT EXISTS(SELECT 1 FROM cda14_private.pubblicazioni_beta WHERE versione_id=v_copy.versione_id AND copia_sha256=v_copy.sha256) THEN RAISE EXCEPTION 'Copia non pubblicata' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('bytes',encode(v_copy.bytes,'base64'),'sha256',v_copy.sha256,'formato','pdf');
 ELSE
  IF p_op NOT IN ('prenota','registra','conferma','salva_copia','pubblica') THEN RAISE EXCEPTION 'Operazione non autorizzata' USING ERRCODE='42501'; END IF;
  IF p_op<>'conferma' AND NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  PERFORM public.blocco_tess_p321();
  PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
  IF (SELECT nuove_scritture FROM cda14_private.stato_operativo_lab WHERE id=true) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Scritture CdA sospese' USING ERRCODE='P3905'; END IF;
  SELECT secret INTO v_key FROM cda14_private.renderer_key_beta WHERE id;
  IF v_key IS NULL THEN RAISE EXCEPTION 'Generatore non configurato'; END IF;
  v_id:=(p_args->>'id')::uuid;
  IF v_id IS NULL THEN RAISE EXCEPTION 'Identificativo assente'; END IF;
  IF p_op='prenota' THEN
   v_seduta:=(p_args->>'seduta_id')::uuid;
   RETURN cda14_private.prenota_documento(v_id,v_seduta,encode(sha256(convert_to('cda-v14-beta-renderer-1','UTF8')),'hex'),nullif(p_args->>'precedente_id','')::uuid,coalesce(p_args->>'nota',''));
  END IF;
  SELECT * INTO STRICT v_versione FROM cda14_private.documenti_versioni WHERE id=v_id FOR UPDATE;
  v_current:=NOT EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v_versione.seduta_id AND x.versione>v_versione.versione);
  IF NOT v_current THEN RAISE EXCEPTION 'Versione non corrente'; END IF;
  IF p_op='registra' THEN
   v_pdf:=decode(p_args->>'pdf','base64');v_docx:=decode(p_args->>'docx','base64');
   IF v_pdf IS NULL OR v_docx IS NULL OR octet_length(v_pdf) NOT BETWEEN 5 AND 1048576 OR octet_length(v_docx) NOT BETWEEN 2 AND 1048576 OR substring(v_pdf from 1 for 5)<>convert_to('%PDF-','UTF8') OR substring(v_docx from 1 for 2)<>convert_to('PK','UTF8') THEN RAISE EXCEPTION 'File non validi'; END IF;
   v_pdf_hash:=encode(sha256(v_pdf),'hex');v_docx_hash:=encode(sha256(v_docx),'hex');
   v_proof:=encode(extensions.hmac(convert_to('cda-beta-pair-v1|'||v_id::text||'|'||v_versione.fonte_sha256||'|'||v_versione.modello_sha256||'|'||v_docx_hash||'|'||v_pdf_hash,'UTF8'),v_key,'sha256'),'hex');
   IF p_args->>'proof' IS DISTINCT FROM v_proof THEN RAISE EXCEPTION 'Provenienza del generatore non verificata' USING ERRCODE='42501'; END IF;
   SELECT coalesce((SELECT sum(dimensione) FROM cda14_private.file_beta WHERE versione_id<>v_id),0)+coalesce((SELECT sum(dimensione) FROM cda14_private.copie_beta),0) INTO v_size;
   IF v_size+octet_length(v_pdf)+octet_length(v_docx)>67108864 THEN RAISE EXCEPTION 'Quota documentale beta raggiunta'; END IF;
   PERFORM cda14_private.registra_impronta_lab(v_id,'docx',v_docx,v_docx_hash);
   PERFORM cda14_private.registra_impronta_lab(v_id,'pdf',v_pdf,v_pdf_hash);
   INSERT INTO cda14_private.file_beta(versione_id,formato,bytes,sha256,dimensione) VALUES(v_id,'docx',v_docx,v_docx_hash,octet_length(v_docx)),(v_id,'pdf',v_pdf,v_pdf_hash,octet_length(v_pdf)) ON CONFLICT DO NOTHING;
   IF NOT EXISTS(SELECT 1 FROM cda14_private.file_beta WHERE versione_id=v_id AND formato='docx' AND sha256=v_docx_hash AND bytes=v_docx) OR NOT EXISTS(SELECT 1 FROM cda14_private.file_beta WHERE versione_id=v_id AND formato='pdf' AND sha256=v_pdf_hash AND bytes=v_pdf) THEN RAISE EXCEPTION 'File gia presenti incompatibili'; END IF;
   PERFORM cda14_private.conferma_documento_lab(v_id,v_docx,v_pdf);
   PERFORM cda14_private.prepara_conferma_singola(v_id,v_pdf);
   RETURN jsonb_build_object('id',v_id,'pdf_sha256',v_pdf_hash,'docx_sha256',v_docx_hash,'verificata',true);
  END IF;
  SELECT * INTO STRICT v_plan FROM cda14_private.piani_conferma_singola WHERE versione_id=v_id;
  IF v_versione.stato<>'verificata_lab' OR NOT EXISTS(SELECT 1 FROM cda14_private.file_beta WHERE versione_id=v_id AND formato='pdf' AND sha256=v_plan.pdf_sha256) OR NOT EXISTS(SELECT 1 FROM cda14_private.file_beta WHERE versione_id=v_id AND formato='docx') THEN RAISE EXCEPTION 'Versione non verificata'; END IF;
  IF p_op='conferma' THEN
   IF p_args->>'accetto' IS DISTINCT FROM 'true' OR p_args->>'sha256' IS DISTINCT FROM v_plan.pdf_sha256 OR NOT cda14_private.candidato_conferma_singola(v_id,v_plan.pdf_sha256) THEN RAISE EXCEPTION 'Conferma non autorizzata o impronta cambiata' USING ERRCODE='42501'; END IF;
   SELECT array_agg(DISTINCT persona_id) INTO v_people FROM public.collegamenti_persone WHERE utente_id=v_actor AND relazione='titolare' AND persona_id IN (v_plan.presidente_seduta,v_plan.segretario_seduta);
   IF coalesce(cardinality(v_people),0)<>1 THEN RAISE EXCEPTION 'Identita del confermante ambigua'; END IF;
   INSERT INTO cda14_private.conferme_beta(versione_id,utente_id,persona_id,sessione_id,pdf_sha256,fonte_sha256) VALUES(v_id,v_actor,v_people[1],v_session,v_plan.pdf_sha256,v_plan.fonte_sha256) ON CONFLICT DO NOTHING;
   RETURN jsonb_build_object('id',v_id,'confermata',true);
  END IF;
  IF NOT EXISTS(SELECT 1 FROM cda14_private.conferme_beta WHERE versione_id=v_id AND pdf_sha256=v_plan.pdf_sha256 AND fonte_sha256=v_versione.fonte_sha256) THEN RAISE EXCEPTION 'Conferma singola non acquisita'; END IF;
  IF p_op='salva_copia' THEN
   v_pdf:=decode(p_args->>'pdf','base64');v_redacted:=(p_args->>'oscurata')::boolean;v_reason:=nullif(btrim(p_args->>'motivo'),'');
   IF v_pdf IS NULL OR octet_length(v_pdf) NOT BETWEEN 5 AND 1048576 OR substring(v_pdf from 1 for 5)<>convert_to('%PDF-','UTF8') OR v_redacted IS NULL OR (v_redacted AND coalesce(length(v_reason),0) NOT BETWEEN 1 AND 500) OR (NOT v_redacted AND v_reason IS NOT NULL) THEN RAISE EXCEPTION 'Copia non valida'; END IF;
   IF NOT v_redacted AND EXISTS(SELECT 1 FROM jsonb_array_elements(v_versione.fonte->'deliberazioni') d CROSS JOIN LATERAL jsonb_array_elements(d->'esiti') e WHERE e->>'esito'<>'ammessa' OR nullif(btrim(e->>'motivazione'),'') IS NOT NULL) THEN RAISE EXCEPTION 'Oscuramenti richiesti per esiti o motivazioni riservate'; END IF;
   v_copy_hash:=encode(sha256(v_pdf),'hex');
   v_proof:=encode(extensions.hmac(convert_to('cda-beta-copy-v1|'||v_id::text||'|'||v_versione.fonte_sha256||'|'||v_plan.pdf_sha256||'|'||v_copy_hash||'|'||v_redacted::text||'|'||encode(sha256(convert_to(coalesce(v_reason,''),'UTF8')),'hex'),'UTF8'),v_key,'sha256'),'hex');
   IF p_args->>'proof' IS DISTINCT FROM v_proof THEN RAISE EXCEPTION 'Provenienza della copia non verificata' USING ERRCODE='42501'; END IF;
   SELECT coalesce((SELECT sum(dimensione) FROM cda14_private.file_beta),0)+coalesce((SELECT sum(dimensione) FROM cda14_private.copie_beta WHERE versione_id<>v_id),0) INTO v_size;
   IF v_size+octet_length(v_pdf)>67108864 THEN RAISE EXCEPTION 'Quota documentale beta raggiunta'; END IF;
   PERFORM cda14_private.prepara_copia_consultabile(v_id,v_pdf,v_redacted,v_reason);
   INSERT INTO cda14_private.copie_beta(versione_id,bytes,sha256,dimensione,originale_sha256,oscurata,motivo,predisposta_da) VALUES(v_id,v_pdf,v_copy_hash,octet_length(v_pdf),v_plan.pdf_sha256,v_redacted,v_reason,v_actor) ON CONFLICT DO NOTHING;
   IF NOT EXISTS(SELECT 1 FROM cda14_private.copie_beta WHERE versione_id=v_id AND bytes=v_pdf AND sha256=v_copy_hash AND oscurata=v_redacted AND motivo IS NOT DISTINCT FROM v_reason) THEN RAISE EXCEPTION 'Copia gia predisposta: revisione separata'; END IF;
   RETURN jsonb_build_object('id',v_id,'copia_sha256',v_copy_hash,'predisposta',true);
  END IF;
  SELECT * INTO STRICT v_copy FROM cda14_private.copie_beta WHERE versione_id=v_id;
  IF p_op<>'pubblica' OR p_args->>'accetto' IS DISTINCT FROM 'true' OR p_args->>'sha256' IS DISTINCT FROM v_copy.sha256 OR v_copy.originale_sha256<>v_plan.pdf_sha256 THEN RAISE EXCEPTION 'Pubblicazione non autorizzata o impronta cambiata' USING ERRCODE='42501'; END IF;
  INSERT INTO cda14_private.pubblicazioni_beta(versione_id,copia_sha256,pubblicata_da) VALUES(v_id,v_copy.sha256,v_actor) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('id',v_id,'pubblicata',true);
 END IF;
 RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(value ORDER BY ord) FROM jsonb_array_elements(v_rows) WITH ORDINALITY t(value,ord) WHERE ord<=25),'[]'),'more',jsonb_array_length(v_rows)>25,'page',v_page);
END $origdoc$ THEN RAISE EXCEPTION 'Definizione CdA concorrente: cda14_private.beta_documenti_authenticated(text,jsonb)'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION cda14_private.fonte_documento(p_seduta uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE s public.cda_sedute%ROWTYPE; v jsonb;
BEGIN
 SELECT * INTO STRICT s FROM public.cda_sedute WHERE id=p_seduta;
 IF s.stato<>'conclusa' THEN RAISE EXCEPTION 'Seduta non conclusa'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cda_deliberazioni WHERE seduta_id=s.id) THEN RAISE EXCEPTION 'Nessuna deliberazione'; END IF;
 IF EXISTS(SELECT 1 FROM public.cda_deliberazioni d WHERE d.seduta_id=s.id AND (d.data_delibera<>s.data_seduta OR d.regole_id<>s.regole_id OR NOT EXISTS(SELECT 1 FROM public.cda_esiti_domande e WHERE e.delibera_id=d.id))) THEN RAISE EXCEPTION 'Fonte deliberativa incoerente'; END IF;
 SELECT jsonb_build_object('schema',CASE WHEN EXISTS(SELECT 1 FROM public.cda_esiti_domande WHERE seduta_id=s.id AND anagrafica_snapshot IS NOT NULL) THEN 'cda-v14-doc-source-2' ELSE 'cda-v14-doc-source-1' END,'seduta',to_jsonb(s),
 'deliberazioni',(SELECT jsonb_agg(jsonb_build_object('id',d.id,'data',d.data_delibera,'in_carica',d.in_carica,'presenti',d.presenti,'presenze',d.presenze_snapshot,'regole',d.regole_snapshot,'esiti',(SELECT jsonb_agg(jsonb_build_object('id',e.id,'persona_id',e.persona_id,'nome',e.nominativo_snapshot,'presentata_il',e.presentata_il,'esito',e.esito,'motivazione',e.motivazione,'favorevoli',e.favorevoli,'contrari',e.contrari,'astenuti',e.astenuti,'voti',e.voti,'qualifica_id',e.qualifica_id,'efficacia',CASE WHEN e.esito='ammessa' THEN d.data_delibera END) || CASE WHEN e.anagrafica_snapshot IS NOT NULL THEN jsonb_build_object('anagrafica',e.anagrafica_snapshot) ELSE '{}'::jsonb END ORDER BY e.id) FROM public.cda_esiti_domande e WHERE e.delibera_id=d.id)) || coalesce((SELECT jsonb_build_object('registrazione',jsonb_build_object('modo',r.modo,'atto_ref',r.atto_ref)) FROM cda14_private.registro_esiti_effettivi r WHERE r.delibera_id=d.id),'{}'::jsonb) ORDER BY d.registrata_il,d.id) FROM public.cda_deliberazioni d WHERE d.seduta_id=s.id)) INTO v;
 RETURN v;
END $function$;
CREATE OR REPLACE FUNCTION cda14_private.beta_documenti_authenticated(p_op text,p_args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE v_scope jsonb; staff boolean; membro boolean; v_actor uuid:=auth.uid(); v_session uuid; v_id uuid; v_seduta uuid; v_versione cda14_private.documenti_versioni%ROWTYPE; v_plan cda14_private.piani_conferma_singola%ROWTYPE; v_copy cda14_private.copie_beta%ROWTYPE; v_file cda14_private.file_beta%ROWTYPE; v_key bytea; v_pdf bytea; v_docx bytea; v_pdf_hash text; v_docx_hash text; v_copy_hash text; v_proof text; v_reason text; v_redacted boolean; v_people uuid[]; v_rows jsonb; v_page integer; v_size bigint; v_fmt text; v_current boolean; v_modello text;
BEGIN
 IF jsonb_typeof(p_args) IS DISTINCT FROM 'object' OR length(p_args::text)>3000000 OR p_op IS NULL THEN RAISE EXCEPTION 'Argomenti non validi'; END IF;
 v_scope:=cda14_private.beta_authenticated('scope','{}'::jsonb);
 staff:=v_scope->>'staff'='true'; membro:=v_scope->>'associato'='true';
 v_session:=(auth.jwt()->>'session_id')::uuid;
 IF v_actor IS NULL OR v_session IS NULL THEN RAISE EXCEPTION 'Sessione non valida' USING ERRCODE='42501'; END IF;
 v_page:=coalesce((p_args->>'page')::integer,1);
 IF v_page NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Pagina non valida'; END IF;
 IF p_op='status' THEN
  RETURN jsonb_build_object('renderer_configurato',EXISTS(SELECT 1 FROM cda14_private.renderer_key_beta WHERE id),'staff',staff,'associato',membro);
 ELSIF p_op='versioni' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
   SELECT v.id versione_id,v.seduta_id,v.versione,v.stato,v.precedente_id,v.nota_revisione,v.fonte_sha256,v.modello_sha256,p.pdf_sha256,
    c.confermata_il,cp.sha256 copia_sha256,cp.oscurata,cp.motivo,b.pubblicata_il
   FROM cda14_private.documenti_versioni v LEFT JOIN cda14_private.piani_conferma_singola p ON p.versione_id=v.id
   LEFT JOIN cda14_private.conferme_beta c ON c.versione_id=v.id LEFT JOIN cda14_private.copie_beta cp ON cp.versione_id=v.id LEFT JOIN cda14_private.pubblicazioni_beta b ON b.versione_id=v.id
   WHERE v.seduta_id=(p_args->>'id')::uuid ORDER BY v.versione DESC OFFSET (v_page-1)*25 LIMIT 26) x;
 ELSIF p_op='candidature' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
   SELECT v.id versione_id,v.versione,s.data_seduta,s.numero_progressivo,s.anno,p.pdf_sha256,
    cda14_private.candidato_conferma_singola(v.id,p.pdf_sha256) candidato,c.confermata_il
   FROM cda14_private.documenti_versioni v JOIN cda14_private.piani_conferma_singola p ON p.versione_id=v.id JOIN public.cda_sedute s ON s.id=v.seduta_id
   LEFT JOIN cda14_private.conferme_beta c ON c.versione_id=v.id
   WHERE (staff OR cda14_private.candidato_conferma_singola(v.id,p.pdf_sha256))
    AND EXISTS(SELECT 1 FROM cda14_private.file_beta f WHERE f.versione_id=v.id AND f.formato='pdf' AND f.sha256=p.pdf_sha256)
    AND NOT EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione)
   ORDER BY s.data_seduta DESC,v.id OFFSET (v_page-1)*25 LIMIT 26) x;
 ELSIF p_op='archivio' THEN
  IF NOT (staff OR membro) THEN RAISE EXCEPTION 'Titolo di consultazione non verificato' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
   SELECT v.id versione_id,v.versione,s.data_seduta,s.numero_progressivo,s.anno,b.copia_sha256,b.pubblicata_il,c.confermata_il,cp.oscurata,
   EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione) sostituita
   FROM cda14_private.pubblicazioni_beta b JOIN cda14_private.copie_beta cp ON cp.versione_id=b.versione_id AND cp.sha256=b.copia_sha256 JOIN cda14_private.documenti_versioni v ON v.id=b.versione_id
   JOIN cda14_private.conferme_beta c ON c.versione_id=v.id JOIN public.cda_sedute s ON s.id=v.seduta_id
   ORDER BY s.data_seduta DESC,v.versione DESC,v.id OFFSET (v_page-1)*25 LIMIT 26) x;
 ELSIF p_op='fonte_versione' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT * INTO STRICT v_versione FROM cda14_private.documenti_versioni WHERE id=(p_args->>'id')::uuid;
  RETURN to_jsonb(v_versione);
 ELSIF p_op='leggi_originale' THEN
  v_id:=(p_args->>'id')::uuid;v_fmt:=p_args->>'formato';
  IF v_fmt IS NULL OR v_fmt NOT IN ('pdf','docx') THEN RAISE EXCEPTION 'Formato non valido'; END IF;
  SELECT * INTO STRICT v_file FROM cda14_private.file_beta WHERE versione_id=v_id AND formato=v_fmt;
  IF NOT staff AND (v_fmt<>'pdf' OR NOT cda14_private.candidato_conferma_singola(v_id,v_file.sha256)) THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('bytes',encode(v_file.bytes,'base64'),'sha256',v_file.sha256,'formato',v_file.formato);
 ELSIF p_op IN ('leggi_copia','leggi_copia_preparata') THEN
  IF p_op='leggi_copia_preparata' AND NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  IF p_op='leggi_copia' AND NOT (staff OR membro) THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT * INTO STRICT v_copy FROM cda14_private.copie_beta WHERE versione_id=(p_args->>'id')::uuid;
  IF p_op='leggi_copia' AND NOT EXISTS(SELECT 1 FROM cda14_private.pubblicazioni_beta WHERE versione_id=v_copy.versione_id AND copia_sha256=v_copy.sha256) THEN RAISE EXCEPTION 'Copia non pubblicata' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('bytes',encode(v_copy.bytes,'base64'),'sha256',v_copy.sha256,'formato','pdf');
 ELSE
  IF p_op NOT IN ('prenota','registra','conferma','salva_copia','pubblica') THEN RAISE EXCEPTION 'Operazione non autorizzata' USING ERRCODE='42501'; END IF;
  IF p_op<>'conferma' AND NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  PERFORM public.blocco_tess_p321();
  PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
  IF (SELECT nuove_scritture FROM cda14_private.stato_operativo_lab WHERE id=true) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Scritture CdA sospese' USING ERRCODE='P3905'; END IF;
  SELECT secret INTO v_key FROM cda14_private.renderer_key_beta WHERE id;
  IF v_key IS NULL THEN RAISE EXCEPTION 'Generatore non configurato'; END IF;
  v_id:=(p_args->>'id')::uuid;
  IF v_id IS NULL THEN RAISE EXCEPTION 'Identificativo assente'; END IF;
  IF p_op='prenota' THEN
   v_seduta:=(p_args->>'seduta_id')::uuid;
   SELECT modello_sha256 INTO v_modello FROM cda14_private.documenti_versioni WHERE id=v_id;
   IF NOT FOUND THEN
    v_modello:=encode(sha256(convert_to(CASE WHEN EXISTS(SELECT 1 FROM public.cda_esiti_domande WHERE seduta_id=v_seduta AND anagrafica_snapshot IS NOT NULL) THEN 'cda-v14-err003-renderer-2' ELSE 'cda-v14-beta-renderer-1' END,'UTF8')),'hex');
   END IF;
   RETURN cda14_private.prenota_documento(v_id,v_seduta,v_modello,nullif(p_args->>'precedente_id','')::uuid,coalesce(p_args->>'nota',''));
  END IF;
  SELECT * INTO STRICT v_versione FROM cda14_private.documenti_versioni WHERE id=v_id FOR UPDATE;
  v_current:=NOT EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v_versione.seduta_id AND x.versione>v_versione.versione);
  IF NOT v_current THEN RAISE EXCEPTION 'Versione non corrente'; END IF;
  IF p_op='registra' THEN
   v_pdf:=decode(p_args->>'pdf','base64');v_docx:=decode(p_args->>'docx','base64');
   IF v_pdf IS NULL OR v_docx IS NULL OR octet_length(v_pdf) NOT BETWEEN 5 AND 1048576 OR octet_length(v_docx) NOT BETWEEN 2 AND 1048576 OR substring(v_pdf from 1 for 5)<>convert_to('%PDF-','UTF8') OR substring(v_docx from 1 for 2)<>convert_to('PK','UTF8') THEN RAISE EXCEPTION 'File non validi'; END IF;
   v_pdf_hash:=encode(sha256(v_pdf),'hex');v_docx_hash:=encode(sha256(v_docx),'hex');
   v_proof:=encode(extensions.hmac(convert_to('cda-beta-pair-v1|'||v_id::text||'|'||v_versione.fonte_sha256||'|'||v_versione.modello_sha256||'|'||v_docx_hash||'|'||v_pdf_hash,'UTF8'),v_key,'sha256'),'hex');
   IF p_args->>'proof' IS DISTINCT FROM v_proof THEN RAISE EXCEPTION 'Provenienza del generatore non verificata' USING ERRCODE='42501'; END IF;
   SELECT coalesce((SELECT sum(dimensione) FROM cda14_private.file_beta WHERE versione_id<>v_id),0)+coalesce((SELECT sum(dimensione) FROM cda14_private.copie_beta),0) INTO v_size;
   IF v_size+octet_length(v_pdf)+octet_length(v_docx)>67108864 THEN RAISE EXCEPTION 'Quota documentale beta raggiunta'; END IF;
   PERFORM cda14_private.registra_impronta_lab(v_id,'docx',v_docx,v_docx_hash);
   PERFORM cda14_private.registra_impronta_lab(v_id,'pdf',v_pdf,v_pdf_hash);
   INSERT INTO cda14_private.file_beta(versione_id,formato,bytes,sha256,dimensione) VALUES(v_id,'docx',v_docx,v_docx_hash,octet_length(v_docx)),(v_id,'pdf',v_pdf,v_pdf_hash,octet_length(v_pdf)) ON CONFLICT DO NOTHING;
   IF NOT EXISTS(SELECT 1 FROM cda14_private.file_beta WHERE versione_id=v_id AND formato='docx' AND sha256=v_docx_hash AND bytes=v_docx) OR NOT EXISTS(SELECT 1 FROM cda14_private.file_beta WHERE versione_id=v_id AND formato='pdf' AND sha256=v_pdf_hash AND bytes=v_pdf) THEN RAISE EXCEPTION 'File gia presenti incompatibili'; END IF;
   PERFORM cda14_private.conferma_documento_lab(v_id,v_docx,v_pdf);
   PERFORM cda14_private.prepara_conferma_singola(v_id,v_pdf);
   RETURN jsonb_build_object('id',v_id,'pdf_sha256',v_pdf_hash,'docx_sha256',v_docx_hash,'verificata',true);
  END IF;
  SELECT * INTO STRICT v_plan FROM cda14_private.piani_conferma_singola WHERE versione_id=v_id;
  IF v_versione.stato<>'verificata_lab' OR NOT EXISTS(SELECT 1 FROM cda14_private.file_beta WHERE versione_id=v_id AND formato='pdf' AND sha256=v_plan.pdf_sha256) OR NOT EXISTS(SELECT 1 FROM cda14_private.file_beta WHERE versione_id=v_id AND formato='docx') THEN RAISE EXCEPTION 'Versione non verificata'; END IF;
  IF p_op='conferma' THEN
   IF p_args->>'accetto' IS DISTINCT FROM 'true' OR p_args->>'sha256' IS DISTINCT FROM v_plan.pdf_sha256 OR NOT cda14_private.candidato_conferma_singola(v_id,v_plan.pdf_sha256) THEN RAISE EXCEPTION 'Conferma non autorizzata o impronta cambiata' USING ERRCODE='42501'; END IF;
   SELECT array_agg(DISTINCT persona_id) INTO v_people FROM public.collegamenti_persone WHERE utente_id=v_actor AND relazione='titolare' AND persona_id IN (v_plan.presidente_seduta,v_plan.segretario_seduta);
   IF coalesce(cardinality(v_people),0)<>1 THEN RAISE EXCEPTION 'Identita del confermante ambigua'; END IF;
   INSERT INTO cda14_private.conferme_beta(versione_id,utente_id,persona_id,sessione_id,pdf_sha256,fonte_sha256) VALUES(v_id,v_actor,v_people[1],v_session,v_plan.pdf_sha256,v_plan.fonte_sha256) ON CONFLICT DO NOTHING;
   RETURN jsonb_build_object('id',v_id,'confermata',true);
  END IF;
  IF NOT EXISTS(SELECT 1 FROM cda14_private.conferme_beta WHERE versione_id=v_id AND pdf_sha256=v_plan.pdf_sha256 AND fonte_sha256=v_versione.fonte_sha256) THEN RAISE EXCEPTION 'Conferma singola non acquisita'; END IF;
  IF p_op='salva_copia' THEN
   v_pdf:=decode(p_args->>'pdf','base64');v_redacted:=(p_args->>'oscurata')::boolean;v_reason:=nullif(btrim(p_args->>'motivo'),'');
   IF v_pdf IS NULL OR octet_length(v_pdf) NOT BETWEEN 5 AND 1048576 OR substring(v_pdf from 1 for 5)<>convert_to('%PDF-','UTF8') OR v_redacted IS NULL OR (v_redacted AND coalesce(length(v_reason),0) NOT BETWEEN 1 AND 500) OR (NOT v_redacted AND v_reason IS NOT NULL) THEN RAISE EXCEPTION 'Copia non valida'; END IF;
   IF NOT v_redacted AND v_versione.fonte->>'schema'='cda-v14-doc-source-2' THEN RAISE EXCEPTION 'Oscurare i dati anagrafici riservati'; END IF;
   IF NOT v_redacted AND EXISTS(SELECT 1 FROM jsonb_array_elements(v_versione.fonte->'deliberazioni') d CROSS JOIN LATERAL jsonb_array_elements(d->'esiti') e WHERE e->>'esito'<>'ammessa' OR nullif(btrim(e->>'motivazione'),'') IS NOT NULL) THEN RAISE EXCEPTION 'Oscuramenti richiesti per esiti o motivazioni riservate'; END IF;
   v_copy_hash:=encode(sha256(v_pdf),'hex');
   v_proof:=encode(extensions.hmac(convert_to('cda-beta-copy-v1|'||v_id::text||'|'||v_versione.fonte_sha256||'|'||v_plan.pdf_sha256||'|'||v_copy_hash||'|'||v_redacted::text||'|'||encode(sha256(convert_to(coalesce(v_reason,''),'UTF8')),'hex'),'UTF8'),v_key,'sha256'),'hex');
   IF p_args->>'proof' IS DISTINCT FROM v_proof THEN RAISE EXCEPTION 'Provenienza della copia non verificata' USING ERRCODE='42501'; END IF;
   SELECT coalesce((SELECT sum(dimensione) FROM cda14_private.file_beta),0)+coalesce((SELECT sum(dimensione) FROM cda14_private.copie_beta WHERE versione_id<>v_id),0) INTO v_size;
   IF v_size+octet_length(v_pdf)>67108864 THEN RAISE EXCEPTION 'Quota documentale beta raggiunta'; END IF;
   PERFORM cda14_private.prepara_copia_consultabile(v_id,v_pdf,v_redacted,v_reason);
   INSERT INTO cda14_private.copie_beta(versione_id,bytes,sha256,dimensione,originale_sha256,oscurata,motivo,predisposta_da) VALUES(v_id,v_pdf,v_copy_hash,octet_length(v_pdf),v_plan.pdf_sha256,v_redacted,v_reason,v_actor) ON CONFLICT DO NOTHING;
   IF NOT EXISTS(SELECT 1 FROM cda14_private.copie_beta WHERE versione_id=v_id AND bytes=v_pdf AND sha256=v_copy_hash AND oscurata=v_redacted AND motivo IS NOT DISTINCT FROM v_reason) THEN RAISE EXCEPTION 'Copia gia predisposta: revisione separata'; END IF;
   RETURN jsonb_build_object('id',v_id,'copia_sha256',v_copy_hash,'predisposta',true);
  END IF;
  SELECT * INTO STRICT v_copy FROM cda14_private.copie_beta WHERE versione_id=v_id;
  IF p_op<>'pubblica' OR p_args->>'accetto' IS DISTINCT FROM 'true' OR p_args->>'sha256' IS DISTINCT FROM v_copy.sha256 OR v_copy.originale_sha256<>v_plan.pdf_sha256 THEN RAISE EXCEPTION 'Pubblicazione non autorizzata o impronta cambiata' USING ERRCODE='42501'; END IF;
  INSERT INTO cda14_private.pubblicazioni_beta(versione_id,copia_sha256,pubblicata_da) VALUES(v_id,v_copy.sha256,v_actor) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('id',v_id,'pubblicata',true);
 END IF;
 RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(value ORDER BY ord) FROM jsonb_array_elements(v_rows) WITH ORDINALITY t(value,ord) WHERE ord<=25),'[]'),'more',jsonb_array_length(v_rows)>25,'page',v_page);
END $f$;
COMMIT;
