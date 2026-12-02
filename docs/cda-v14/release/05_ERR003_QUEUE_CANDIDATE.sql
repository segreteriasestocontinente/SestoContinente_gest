-- Additive candidate. Execute only after CdA v1.4 04 and SEMPL002/003.
-- No data backfill. Private agenda: one active reservation per request/adhesion/person.
BEGIN;
CREATE TABLE cda14_private.agenda_ammissioni (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 seduta_id uuid NOT NULL REFERENCES public.cda_sedute(id),
 adesione_id uuid NOT NULL REFERENCES public.adesioni(id),
 richiesta_id uuid NOT NULL REFERENCES public.richieste(id),
 persona_id uuid NOT NULL REFERENCES public.persone(id),
 stagione_id uuid NOT NULL REFERENCES public.stagioni(id),
 impronta text NOT NULL CHECK(impronta~'^[a-f0-9]{64}$'),
 attore uuid NOT NULL,
 registrata_il timestamptz NOT NULL DEFAULT now(),
 rilasciata_il timestamptz,
 motivo_rilascio text,
 CHECK((rilasciata_il IS NULL)=(motivo_rilascio IS NULL))
);
CREATE UNIQUE INDEX err003_agenda_adesione ON cda14_private.agenda_ammissioni(adesione_id) WHERE rilasciata_il IS NULL;
CREATE UNIQUE INDEX err003_agenda_richiesta ON cda14_private.agenda_ammissioni(richiesta_id) WHERE rilasciata_il IS NULL;
CREATE UNIQUE INDEX err003_agenda_persona ON cda14_private.agenda_ammissioni(persona_id) WHERE rilasciata_il IS NULL;
ALTER TABLE cda14_private.agenda_ammissioni ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cda14_private.agenda_ammissioni FROM PUBLIC,anon,authenticated,service_role;

-- An approval receipt is authoritative; historical fallback only if the
-- exact creation/approval instant and a unique request/adhesion identify the row.
-- Previously explicit provenance is also authoritative. No "latest request" guess.
CREATE FUNCTION cda14_private.coda_ammissioni(p_seduta uuid DEFAULT NULL)
RETURNS TABLE(id uuid,richiesta_id uuid,persona_id uuid,stagione_id uuid,nome text,cognome text,stagione text,presentata_il date,categoria text,impronta text,riservata boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $q$
 WITH links AS (
 SELECT a.id,r.id richiesta_id,a.persona_id,a.stagione_id,p.nome,p.cognome,s.nome stagione,
 (r.inviata_il AT TIME ZONE 'Europe/Rome')::date presentata_il,coalesce(pr.categoria,'da_classificare') categoria,
 encode(sha256(convert_to(jsonb_build_array(a.id,r.id,a.persona_id,a.stagione_id,a.stato,a.data_approvazione,r.modificato_il,r.inviata_il,r.versione_statuto,r.versione_privacy,p.nome,p.cognome,p.data_nascita,p.luogo_nascita,p.codice_fiscale,p.indirizzo,p.cap,p.comune)::text,'UTF8')),'hex') impronta,
 ag.seduta_id IS NOT NULL riservata,
 count(*) OVER(PARTITION BY r.id) nr,count(*) OVER(PARTITION BY a.id) na,count(*) OVER(PARTITION BY a.persona_id) np
 FROM public.adesioni a JOIN public.persone p ON p.id=a.persona_id
 JOIN public.stagioni s ON s.id=a.stagione_id
 JOIN public.richieste r ON r.persona_id=a.persona_id AND r.stato='approvata'
 LEFT JOIN public.provenienza_adesioni pr ON pr.adesione_id=a.id
 LEFT JOIN cda14_private.agenda_ammissioni ag ON ag.adesione_id=a.id AND ag.rilasciata_il IS NULL
 WHERE a.stato='da_perfezionare' AND a.verbale_cda_id IS NULL
 AND r.inviata_il IS NOT NULL AND r.esaminata_il IS NOT NULL AND r.esaminatore_id IS NOT NULL
 AND r.inviata_il<=r.esaminata_il AND r.presa_visione AND r.flag_statuto AND r.flag_privacy
 AND nullif(btrim(r.versione_statuto),'') IS NOT NULL AND nullif(btrim(r.versione_privacy),'') IS NOT NULL
 AND r.versione_statuto<>'DA_CONFIGURARE' AND r.versione_privacy<>'DA_CONFIGURARE'
 AND r.versione_statuto NOT LIKE 'TEST-COLLAUDO-%' AND r.versione_privacy NOT LIKE 'TEST-COLLAUDO-%' AND coalesce(r.immagini_versione,'') NOT LIKE 'TEST-COLLAUDO-%'
 AND (pr.categoria IS NULL OR pr.categoria='da_classificare' OR (pr.categoria='nuova_online' AND pr.richiesta_id=r.id)) AND pr.qualifica_id IS NULL
 AND (pr.richiesta_id IS NULL OR pr.richiesta_id=r.id)
 AND (pr.richiesta_id=r.id OR EXISTS(
   SELECT 1 FROM sempl_a_private.decisioni_domanda d WHERE d.pratica_id=r.id AND d.esito->>'stato'='approvata'
   AND d.esito->>'persona_id'=a.persona_id::text AND d.esito->>'adesione_id'=a.id::text AND d.esito->>'stagione_id'=a.stagione_id::text
 ) OR (a.data_approvazione=r.esaminata_il AND NOT EXISTS(SELECT 1 FROM sempl_a_private.decisioni_domanda d WHERE d.pratica_id=r.id AND d.esito->>'stato'='approvata')))
 AND NOT EXISTS(SELECT 1 FROM public.qualifiche_associative q WHERE q.persona_id=a.persona_id)
 AND NOT EXISTS(SELECT 1 FROM public.adesioni old WHERE old.persona_id=a.persona_id AND old.id<>a.id AND (old.stato IN ('attiva','sospesa') OR old.verbale_cda_id IS NOT NULL))
 AND NOT EXISTS(SELECT 1 FROM public.cda_adesioni l WHERE l.adesione_id=a.id)
 AND NOT EXISTS(SELECT 1 FROM public.cda_esiti_domande e WHERE (e.adesione_id=a.id OR e.richiesta_id=r.id OR e.persona_id=a.persona_id) AND (e.esito IN ('ammessa','respinta') OR EXISTS(SELECT 1 FROM public.cda_sedute ss WHERE ss.id=e.seduta_id AND ss.stato<>'conclusa')))
 AND NOT EXISTS(SELECT 1 FROM cda14_private.agenda_ammissioni ar WHERE ar.rilasciata_il IS NULL AND (ar.adesione_id=a.id OR ar.richiesta_id=r.id OR ar.persona_id=a.persona_id) AND ar.seduta_id IS DISTINCT FROM p_seduta)
 AND (p_seduta IS NULL OR EXISTS(SELECT 1 FROM public.cda_sedute ss WHERE ss.id=p_seduta AND ss.stato IN ('preparazione','convocata','in_corso') AND ss.data_seduta>=(r.inviata_il AT TIME ZONE 'Europe/Rome')::date))
 )
 SELECT l.id,l.richiesta_id,l.persona_id,l.stagione_id,l.nome,l.cognome,l.stagione,l.presentata_il,l.categoria,l.impronta,l.riservata FROM links l
 WHERE l.nr=1 AND l.na=1 AND l.np=1
$q$;
REVOKE ALL ON FUNCTION cda14_private.coda_ammissioni(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION cda14_private.riserva_ammissioni(p_seduta uuid,p_elenco jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $q$
DECLARE item jsonb; row_q record; sid public.cda_sedute%ROWTYPE; nr integer:=0;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) THEN RAISE EXCEPTION 'Accesso negato' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_elenco) IS DISTINCT FROM 'array' OR jsonb_array_length(p_elenco) NOT BETWEEN 1 AND 25 OR (SELECT count(DISTINCT value->>'id') FROM jsonb_array_elements(p_elenco))<>jsonb_array_length(p_elenco) THEN RAISE EXCEPTION 'Selezione non valida'; END IF;
 PERFORM public.blocco_tess_p321();
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 IF (SELECT nuove_scritture FROM cda14_private.stato_operativo_lab WHERE id=true) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Scritture CdA sospese'; END IF;
 -- Avoid waiting on a legacy writer which holds a request row before the shared lock.
 LOCK TABLE public.richieste,public.adesioni,public.persone,public.stagioni,public.provenienza_adesioni,public.cda_adesioni,public.cda_esiti_domande,public.qualifiche_associative IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 SELECT * INTO STRICT sid FROM public.cda_sedute WHERE id=p_seduta FOR UPDATE;
 IF sid.stato NOT IN ('preparazione','convocata','in_corso') THEN RAISE EXCEPTION 'Seduta non modificabile'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_elenco) ORDER BY value->>'id' LOOP
  SELECT * INTO STRICT row_q FROM cda14_private.coda_ammissioni(p_seduta) q WHERE q.id=(item->>'id')::uuid AND q.richiesta_id=(item->>'richiesta_id')::uuid AND q.impronta=item->>'impronta';
  IF row_q.riservata THEN
   IF NOT EXISTS(SELECT 1 FROM cda14_private.agenda_ammissioni ag WHERE ag.seduta_id=p_seduta AND ag.adesione_id=row_q.id AND ag.rilasciata_il IS NULL AND ag.impronta=row_q.impronta) THEN RAISE EXCEPTION 'Prenotazione cambiata'; END IF;
  ELSE
   IF row_q.categoria='da_classificare' THEN
    PERFORM cda14_private.beta_operativa('classifica',jsonb_build_object('adesione_id',row_q.id,'categoria','nuova_online','richiesta_id',row_q.richiesta_id,'evidenza_ref','Domanda approvata: '||row_q.richiesta_id::text));
   END IF;
   INSERT INTO cda14_private.agenda_ammissioni(seduta_id,adesione_id,richiesta_id,persona_id,stagione_id,impronta,attore)
   VALUES(p_seduta,row_q.id,row_q.richiesta_id,row_q.persona_id,row_q.stagione_id,row_q.impronta,auth.uid());
  END IF;
  nr:=nr+1;
 END LOOP;
 RETURN jsonb_build_object('id',p_seduta,'selezionate',nr);
END $q$;
REVOKE ALL ON FUNCTION cda14_private.riserva_ammissioni(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION cda14_private.rilascia_agenda(p_seduta uuid,p_adesione uuid,p_motivo text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $q$
BEGIN
 UPDATE cda14_private.agenda_ammissioni SET rilasciata_il=now(),motivo_rilascio=p_motivo
 WHERE seduta_id=p_seduta AND (p_adesione IS NULL OR adesione_id=p_adesione) AND rilasciata_il IS NULL;
END $q$;
REVOKE ALL ON FUNCTION cda14_private.rilascia_agenda(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
DO $guard$ BEGIN
 IF (SELECT prosrc FROM pg_catalog.pg_proc WHERE oid='cda14_private.beta_operativa(text,jsonb)'::regprocedure) IS DISTINCT FROM $origop$
DECLARE v_id uuid; v_persona uuid; v_mandato uuid; v_data date; v_al date; v_ref text; v_carica text; v_pg integer; v_rows jsonb; v_s public.cda_sedute%ROWTYPE; v_a public.adesioni%ROWTYPE; v_r public.richieste%ROWTYPE; v_q public.qualifiche_associative%ROWTYPE; v_item jsonb; v_num integer; v_cat text; v_pr public.provenienza_adesioni%ROWTYPE; v_ora time; v_anno integer; v_regole uuid;
BEGIN
 IF NOT public.is_staff() THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 v_pg:=coalesce((p_args->>'page')::integer,1);
 IF v_pg NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Pagina non valida'; END IF;
 CASE p_op
 WHEN 'persone' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
 SELECT id,nome,cognome FROM public.persone WHERE length(coalesce(p_args->>'q',''))<=100 AND concat_ws(' ',cognome,nome) ILIKE '%'||coalesce(p_args->>'q','')||'%' ORDER BY cognome,nome,id OFFSET (v_pg-1)*25 LIMIT 26) x;
 WHEN 'pratiche' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
 SELECT a.id,a.persona_id,p.nome,p.cognome,a.stato,pr.categoria,pr.qualifica_id,pr.presentata_il,pr.richiesta_id,
 (SELECT r.id FROM public.richieste r WHERE r.persona_id=a.persona_id AND r.stato='approvata' ORDER BY r.inviata_il DESC NULLS LAST,r.id LIMIT 1) richiesta_suggerita,
 EXISTS(SELECT 1 FROM public.cda_adesioni l WHERE l.adesione_id=a.id) legacy,
 (SELECT e.esito FROM public.cda_esiti_domande e JOIN public.cda_deliberazioni d ON d.id=e.delibera_id WHERE e.adesione_id=a.id ORDER BY d.data_delibera DESC,d.registrata_il DESC LIMIT 1) ultimo_esito
 FROM public.adesioni a JOIN public.persone p ON p.id=a.persona_id LEFT JOIN public.provenienza_adesioni pr ON pr.adesione_id=a.id
 WHERE a.stato='da_perfezionare' AND length(coalesce(p_args->>'q',''))<=100 AND concat_ws(' ',p.cognome,p.nome) ILIKE '%'||coalesce(p_args->>'q','')||'%'
 ORDER BY p.cognome,p.nome,a.id OFFSET (v_pg-1)*25 LIMIT 26) x;
 WHEN 'libro' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
 SELECT q.id,q.persona_id,p.nome,p.cognome,q.origine,q.ammessa_il,q.evidenza_ref,q.cessata_il,q.causa_cessazione,
 (SELECT e.evidenza_ref FROM public.eventi_qualifica_associativa e WHERE e.qualifica_id=q.id ORDER BY e.registrato_il DESC,e.id DESC LIMIT 1) ultima_evidenza
 FROM public.qualifiche_associative q JOIN public.persone p ON p.id=q.persona_id
 WHERE length(coalesce(p_args->>'q',''))<=100 AND concat_ws(' ',p.cognome,p.nome) ILIKE '%'||coalesce(p_args->>'q','')||'%'
 ORDER BY p.cognome,p.nome,q.id OFFSET (v_pg-1)*25 LIMIT 26) x;
 WHEN 'cariche' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
 SELECT c.id,c.persona_id,p.nome,p.cognome,c.carica,c.dal,c.al,c.mandato_id,c.atto_nomina_ref FROM public.cda_cariche c JOIN public.persone p ON p.id=c.persona_id ORDER BY c.dal DESC,c.id OFFSET (v_pg-1)*25 LIMIT 26) x;
 WHEN 'seduta_dettaglio' THEN
 SELECT * INTO STRICT v_s FROM public.cda_sedute WHERE id=(p_args->>'id')::uuid;
 RETURN jsonb_build_object('seduta',to_jsonb(v_s),
 'assetto',(SELECT to_jsonb(a) FROM public.cda_assetti_seduta a WHERE a.seduta_id=v_s.id),
 'presenze',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.nominativo_snapshot) FROM public.cda_presenze p WHERE p.seduta_id=v_s.id),'[]'),
 'mandati',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.cognome,m.nome,m.id) FROM (SELECT m.id,m.persona_id,p.nome,p.cognome FROM public.cda_mandati m JOIN public.persone p ON p.id=m.persona_id WHERE v_s.data_seduta BETWEEN m.dal AND m.al AND (m.cessato_il IS NULL OR m.cessato_il>v_s.data_seduta)) m),'[]'),
 'cariche',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.carica,c.id) FROM (SELECT c.id,c.persona_id,c.carica,p.nome,p.cognome FROM public.cda_cariche c JOIN public.persone p ON p.id=c.persona_id WHERE c.dal<=v_s.data_seduta AND (c.al IS NULL OR c.al>=v_s.data_seduta)) c),'[]'),
 'esiti',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM (SELECT e.id,e.adesione_id,e.esito,e.favorevoli,e.contrari,e.astenuti,p.nome,p.cognome FROM public.cda_esiti_domande e JOIN public.persone p ON p.id=e.persona_id WHERE e.seduta_id=v_s.id) e),'[]'));
 WHEN 'fonte' THEN RETURN cda14_private.fonte_documento((p_args->>'id')::uuid);
 ELSE
  PERFORM public.blocco_tess_p321();
  PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
  IF (SELECT nuove_scritture FROM cda14_private.stato_operativo_lab WHERE id=true) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Scritture CdA sospese' USING ERRCODE='P3905'; END IF;
  CASE p_op
  WHEN 'crea_mandato' THEN
   v_persona:=(p_args->>'persona_id')::uuid; v_data:=(p_args->>'dal')::date; v_al:=(p_args->>'al')::date; v_ref:=btrim(p_args->>'atto_ref');
   IF v_data IS NULL OR v_al IS NULL OR v_al<v_data OR v_al>(v_data+interval '4 years')::date OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Mandato non documentato o date non valide'; END IF;
   IF EXISTS(SELECT 1 FROM public.cda_mandati m WHERE m.persona_id=v_persona AND m.dal<=v_al AND coalesce(m.cessato_il,m.al)>=v_data) THEN RAISE EXCEPTION 'Mandato sovrapposto'; END IF;
   INSERT INTO public.cda_mandati(persona_id,dal,al,atto_nomina_ref) VALUES(v_persona,v_data,v_al,v_ref) RETURNING id INTO v_id;
  WHEN 'cessa_mandato' THEN
   v_id:=(p_args->>'id')::uuid;v_data:=(p_args->>'data')::date;v_ref:=btrim(p_args->>'atto_ref');
   IF p_args->>'conferma' IS DISTINCT FROM 'true' OR v_data IS NULL OR v_data>(now() AT TIME ZONE 'Europe/Rome')::date OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 OR coalesce(length(btrim(p_args->>'motivo')),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Cessazione non documentata'; END IF;
   IF EXISTS(SELECT 1 FROM public.cda_deliberazioni d WHERE d.data_delibera>=v_data AND EXISTS(SELECT 1 FROM jsonb_array_elements(d.mandati_snapshot) m WHERE m->>'id'=v_id::text)) THEN RAISE EXCEPTION 'Rettifica storica separata necessaria'; END IF;
   UPDATE public.cda_mandati SET cessato_il=v_data,causa_cessazione=btrim(p_args->>'motivo') WHERE id=v_id AND cessato_il IS NULL AND v_data BETWEEN dal AND al;
   IF NOT FOUND THEN RAISE EXCEPTION 'Mandato non cessabile'; END IF;
   INSERT INTO cda14_private.eventi_mandati_beta(mandato_id,attore,data_evento,atto_ref,motivo) VALUES(v_id,auth.uid(),v_data,v_ref,btrim(p_args->>'motivo'));
  WHEN 'crea_carica' THEN
   v_persona:=(p_args->>'persona_id')::uuid; v_mandato:=nullif(p_args->>'mandato_id','')::uuid; v_data:=(p_args->>'dal')::date; v_al:=nullif(p_args->>'al','')::date; v_ref:=btrim(p_args->>'atto_ref'); v_carica:=p_args->>'carica';
   IF v_data IS NULL OR (v_al IS NOT NULL AND v_al<v_data) OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 OR v_carica IS NULL OR v_carica NOT IN ('presidente','vicepresidente','segretario','tesoriere') THEN RAISE EXCEPTION 'Carica non valida'; END IF;
   IF v_carica IN ('presidente','vicepresidente') AND NOT EXISTS(SELECT 1 FROM public.cda_mandati m WHERE m.id=v_mandato AND m.persona_id=v_persona AND v_data BETWEEN m.dal AND m.al AND v_al IS NOT NULL AND v_al<=coalesce(m.cessato_il,m.al)) THEN RAISE EXCEPTION 'Carica senza mandato documentato'; END IF;
   IF EXISTS(SELECT 1 FROM public.cda_cariche c WHERE c.carica=v_carica AND c.dal<=coalesce(v_al,'infinity'::date) AND coalesce(c.al,'infinity'::date)>=v_data) THEN RAISE EXCEPTION 'Carica sovrapposta'; END IF;
   INSERT INTO public.cda_cariche(persona_id,mandato_id,carica,dal,al,atto_nomina_ref) VALUES(v_persona,v_mandato,v_carica,v_data,v_al,v_ref) RETURNING id INTO v_id;
  WHEN 'documenta_qualifica' THEN
   v_persona:=(p_args->>'persona_id')::uuid; v_data:=nullif(p_args->>'ammessa_il','')::date; v_ref:=btrim(p_args->>'evidenza_ref');
   IF coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 OR v_data>(now() AT TIME ZONE 'Europe/Rome')::date THEN RAISE EXCEPTION 'Evidenza storica non valida'; END IF;
   INSERT INTO public.qualifiche_associative(persona_id,origine,ammessa_il,evidenza_ref) VALUES(v_persona,'storica_documentata',v_data,v_ref) RETURNING id INTO v_id;
   INSERT INTO public.eventi_qualifica_associativa(qualifica_id,tipo,data_evento,evidenza_ref) VALUES(v_id,'riconciliazione_storica',v_data,v_ref);
  WHEN 'cessa_qualifica' THEN
   v_id:=(p_args->>'id')::uuid;v_data:=(p_args->>'data')::date;v_ref:=btrim(p_args->>'atto_ref');v_cat:=p_args->>'causa';
   IF p_args->>'conferma' IS DISTINCT FROM 'true' OR v_data IS NULL OR v_data>(now() AT TIME ZONE 'Europe/Rome')::date OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 OR v_cat IS NULL OR v_cat NOT IN ('recesso','esclusione','morosita','decesso','rettifica') THEN RAISE EXCEPTION 'Cessazione non documentata'; END IF;
   SELECT * INTO STRICT v_q FROM public.qualifiche_associative WHERE id=v_id AND cessata_il IS NULL FOR UPDATE;
   IF v_q.ammessa_il IS NOT NULL AND v_data<v_q.ammessa_il THEN RAISE EXCEPTION 'Data precedente alla qualifica'; END IF;
   IF v_cat IN ('recesso','esclusione') AND (nullif(p_args->>'comunicata_il','')::date IS NULL OR v_data<nullif(p_args->>'comunicata_il','')::date+30) THEN RAISE EXCEPTION 'Termine di comunicazione non rispettato'; END IF;
   IF v_cat='esclusione' AND p_args->>'ricorso_verificato' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Verificare assenza o definizione del ricorso sospensivo'; END IF;
   IF v_cat='morosita' AND NOT EXISTS(SELECT 1 FROM cda14_private.morosita_da_segnalare m WHERE m.qualifica_id=v_id AND v_data>(m.scadenza+interval '2 months')::date) THEN RAISE EXCEPTION 'Morosita oltre due mesi non verificata'; END IF;
   UPDATE public.qualifiche_associative SET cessata_il=v_data,causa_cessazione=v_cat WHERE id=v_id;
   INSERT INTO public.eventi_qualifica_associativa(qualifica_id,tipo,data_evento,evidenza_ref) VALUES(v_id,CASE WHEN v_cat='morosita' THEN 'decadenza' ELSE v_cat END,v_data,v_ref);
   -- Nessun aggiornamento automatico delle adesioni annuali, tessere o accessi sportivi.
  WHEN 'classifica' THEN
   v_id:=(p_args->>'adesione_id')::uuid; v_cat:=p_args->>'categoria'; v_ref:=btrim(p_args->>'evidenza_ref'); v_data:=nullif(p_args->>'presentata_il','')::date;
   IF v_cat IS NULL OR v_cat NOT IN ('nuova_online','nuova_manualizzata','rinnovo','storica') OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Classificazione non documentata'; END IF;
   SELECT * INTO STRICT v_a FROM public.adesioni WHERE id=v_id FOR UPDATE;
   IF v_a.stato<>'da_perfezionare' THEN RAISE EXCEPTION 'Pratica non in attesa'; END IF;
   IF v_cat='nuova_online' THEN
    SELECT * INTO STRICT v_r FROM public.richieste WHERE id=(p_args->>'richiesta_id')::uuid AND persona_id=v_a.persona_id AND stato='approvata' FOR UPDATE;
    IF v_r.inviata_il IS NULL THEN RAISE EXCEPTION 'Data richiesta non disponibile'; END IF;
    v_data:=(v_r.inviata_il AT TIME ZONE 'Europe/Rome')::date;
   ELSIF v_cat='nuova_manualizzata' AND v_data IS NULL THEN RAISE EXCEPTION 'Data di presentazione obbligatoria';
   ELSIF v_cat IN ('storica','rinnovo') THEN
    SELECT * INTO STRICT v_q FROM public.qualifiche_associative WHERE persona_id=v_a.persona_id AND cessata_il IS NULL AND (ammessa_il IS NULL OR ammessa_il<=(now() AT TIME ZONE 'Europe/Rome')::date);
   END IF;
   IF v_data>(now() AT TIME ZONE 'Europe/Rome')::date THEN RAISE EXCEPTION 'Data futura'; END IF;
   INSERT INTO public.provenienza_adesioni(adesione_id,richiesta_id,qualifica_id,categoria,evidenza_ref,presentata_il) VALUES(v_id,v_r.id,v_q.id,v_cat,v_ref,v_data)
   ON CONFLICT(adesione_id) DO UPDATE SET richiesta_id=excluded.richiesta_id,qualifica_id=excluded.qualifica_id,categoria=excluded.categoria,evidenza_ref=excluded.evidenza_ref,presentata_il=excluded.presentata_il;
  WHEN 'crea_seduta' THEN
   v_data:=(p_args->>'data_seduta')::date; v_ref:=btrim(p_args->>'verifica_ref'); v_num:=(p_args->>'eletti')::integer;
   IF v_data IS NULL OR v_data<DATE '2024-04-16' OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 OR v_num IS NULL OR v_num NOT IN (3,5,7) THEN RAISE EXCEPTION 'Assetto o data non validi'; END IF;
   SELECT id INTO STRICT v_regole FROM public.cda_regole_versioni WHERE codice='STATUTO-2024-04-16' AND fonte_sha256='8a70618930c4adf30d0de6a5e847fdf77bd9dbafaab548f5b7f15888ca10f9ac';
   INSERT INTO public.cda_sedute(data_seduta,modalita,luogo,periodo_dal,periodo_al,regole_id) VALUES(v_data,p_args->>'modalita',nullif(btrim(p_args->>'luogo'),''),nullif(p_args->>'periodo_dal','')::date,nullif(p_args->>'periodo_al','')::date,v_regole) RETURNING id INTO v_id;
   INSERT INTO public.cda_assetti_seduta(seduta_id,eletti,verifica_ref,ordinaria_autorizzata) VALUES(v_id,v_num,v_ref,true);
  WHEN 'convoca_seduta' THEN
   v_id:=(p_args->>'id')::uuid;v_ref:=btrim(p_args->>'atto_ref');
   IF coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Convocazione non documentata'; END IF;
   UPDATE public.cda_sedute SET stato='convocata' WHERE id=v_id AND stato='preparazione';
   IF NOT FOUND THEN RAISE EXCEPTION 'Seduta non convocabile'; END IF;
   INSERT INTO cda14_private.eventi_sedute_beta(seduta_id,tipo,attore,evidenza_ref) VALUES(v_id,'convocazione',auth.uid(),v_ref);
  WHEN 'annulla_seduta' THEN
   v_id:=(p_args->>'id')::uuid;v_ref:=btrim(p_args->>'atto_ref');
   IF p_args->>'conferma' IS DISTINCT FROM 'true' OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Annullamento non documentato'; END IF;
   UPDATE public.cda_sedute SET stato='annullata' WHERE id=v_id AND stato IN ('preparazione','convocata','in_corso') AND NOT EXISTS(SELECT 1 FROM public.cda_deliberazioni WHERE seduta_id=v_id);
   IF NOT FOUND THEN RAISE EXCEPTION 'Seduta non annullabile'; END IF;
   INSERT INTO cda14_private.eventi_sedute_beta(seduta_id,tipo,attore,evidenza_ref) VALUES(v_id,'annullamento',auth.uid(),v_ref);
  WHEN 'salva_presenze' THEN
   v_id:=(p_args->>'id')::uuid;
   SELECT * INTO STRICT v_s FROM public.cda_sedute WHERE id=v_id FOR UPDATE;
   IF v_s.stato NOT IN ('preparazione','convocata','in_corso') OR EXISTS(SELECT 1 FROM public.cda_deliberazioni WHERE seduta_id=v_id) OR jsonb_typeof(p_args->'presenze') IS DISTINCT FROM 'array' OR jsonb_array_length(p_args->'presenze') NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Presenze non modificabili'; END IF;
   DELETE FROM public.cda_presenze WHERE seduta_id=v_id;
   FOR v_item IN SELECT value FROM jsonb_array_elements(p_args->'presenze') LOOP
    v_persona:=(v_item->>'persona_id')::uuid;
    SELECT id INTO v_mandato FROM public.cda_mandati WHERE persona_id=v_persona AND v_s.data_seduta BETWEEN dal AND al AND (cessato_il IS NULL OR cessato_il>v_s.data_seduta);
    INSERT INTO public.cda_presenze(seduta_id,persona_id,mandato_id,nominativo_snapshot,cariche_snapshot,presenza,diritto_voto,presiede,verbalizza)
    SELECT v_id,p.id, v_mandato,concat_ws(' ',p.nome,p.cognome),ARRAY(SELECT c.carica FROM public.cda_cariche c WHERE c.persona_id=p.id AND c.dal<=v_s.data_seduta AND (c.al IS NULL OR c.al>=v_s.data_seduta) ORDER BY c.carica),v_item->>'presenza',v_mandato IS NOT NULL,coalesce((v_item->>'presiede')::boolean,false),coalesce((v_item->>'verbalizza')::boolean,false) FROM public.persone p WHERE p.id=v_persona;
    IF NOT FOUND THEN RAISE EXCEPTION 'Persona non disponibile'; END IF;
   END LOOP;
  WHEN 'apri_seduta' THEN
   v_id:=(p_args->>'id')::uuid; v_ora:=(p_args->>'ora')::time;
   UPDATE public.cda_sedute SET stato='in_corso',ora_apertura=v_ora WHERE id=v_id AND stato IN ('preparazione','convocata') AND data_seduta<=(now() AT TIME ZONE 'Europe/Rome')::date AND v_ora IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'Seduta non apribile'; END IF;
  WHEN 'delibera' THEN
   v_id:=cda14_private.registra_delibera((p_args->>'operazione_id')::uuid,(p_args->>'seduta_id')::uuid,p_args->'esiti');
  WHEN 'chiudi_seduta' THEN
   v_id:=(p_args->>'id')::uuid; v_ora:=(p_args->>'ora')::time;
   SELECT * INTO STRICT v_s FROM public.cda_sedute WHERE id=v_id FOR UPDATE;
   IF v_s.stato<>'in_corso' OR v_s.ora_apertura IS NULL OR v_ora IS NULL OR v_ora<v_s.ora_apertura OR NOT EXISTS(SELECT 1 FROM public.cda_deliberazioni WHERE seduta_id=v_id) THEN RAISE EXCEPTION 'Seduta non chiudibile'; END IF;
   v_anno:=extract(year from v_s.data_seduta)::integer;
   SELECT coalesce(max(numero_progressivo),0)+1 INTO v_num FROM public.cda_sedute WHERE anno=v_anno;
   UPDATE public.cda_sedute SET stato='conclusa',ora_chiusura=v_ora,anno=v_anno,numero_progressivo=v_num WHERE id=v_id;
  ELSE RAISE EXCEPTION 'Operazione non autorizzata' USING ERRCODE='42501';
  END CASE;
  RETURN jsonb_build_object('id',v_id);
 END CASE;
 RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(value ORDER BY ord) FROM jsonb_array_elements(v_rows) WITH ORDINALITY t(value,ord) WHERE ord<=25),'[]'),'more',jsonb_array_length(v_rows)>25,'page',v_pg);
END $origop$ THEN RAISE EXCEPTION 'Definizione CdA concorrente: cda14_private.beta_operativa(text,jsonb)'; END IF;
END $guard$;
DO $guard$ BEGIN
 IF (SELECT prosrc FROM pg_catalog.pg_proc WHERE oid='cda14_private.beta_authenticated(text,jsonb)'::regprocedure) IS DISTINCT FROM $origauth$
DECLARE v_jwt jsonb:=auth.jwt(); v_actor uuid:=auth.uid(); v_session uuid; v_scope jsonb;
BEGIN
 IF v_actor IS NULL OR v_jwt->>'role' IS DISTINCT FROM 'authenticated' OR v_jwt->>'sub' IS DISTINCT FROM v_actor::text OR coalesce(v_jwt->>'session_id','') !~ '^[0-9a-fA-F-]{36}$' OR jsonb_typeof(p_args) IS DISTINCT FROM 'object' OR length(p_args::text)>100000 THEN RAISE EXCEPTION 'Sessione o argomenti non validi' USING ERRCODE='42501'; END IF;
 v_session:=(v_jwt->>'session_id')::uuid;
 IF p_op='prepara_avvisi' THEN
  v_scope:=cda14_private.gateway_h4(v_actor,v_session,'scope','{}'::jsonb);
  IF v_scope->>'staff' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  RETURN cda14_private.genera_avvisi_beta();
 END IF;
 IF p_op IN ('scope','conferme','rigetti','morosita','mandati','ricorsi_staff','rigetti_staff','sedute','prepara_avvisi','ricorso_online','ricorso_scritto','esito_ricorso') THEN
  RETURN cda14_private.gateway_h4(v_actor,v_session,p_op,p_args);
 END IF;
 IF p_op NOT IN ('persone','pratiche','libro','cariche','seduta_dettaglio','fonte','crea_mandato','cessa_mandato','crea_carica','documenta_qualifica','cessa_qualifica','classifica','crea_seduta','convoca_seduta','annulla_seduta','salva_presenze','apri_seduta','delibera','chiudi_seduta') THEN RAISE EXCEPTION 'Operazione non autorizzata' USING ERRCODE='42501'; END IF;
 v_scope:=cda14_private.gateway_h4(v_actor,v_session,'scope','{}'::jsonb);
 IF v_scope->>'staff' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 RETURN cda14_private.beta_operativa(p_op,p_args);
END $origauth$ THEN RAISE EXCEPTION 'Definizione CdA concorrente: cda14_private.beta_authenticated(text,jsonb)'; END IF;
END $guard$;
-- Factual recording receipt, never inferred from a pending application.
CREATE TABLE cda14_private.registro_esiti_effettivi(
 delibera_id uuid PRIMARY KEY REFERENCES public.cda_deliberazioni(id),
 modo text NOT NULL CHECK(modo IN ('in_seduta','seduta_gia_avvenuta')),
 atto_ref text NOT NULL CHECK(length(btrim(atto_ref)) BETWEEN 1 AND 500),
 attore uuid NOT NULL,
 registrata_il timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cda14_private.registro_esiti_effettivi ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cda14_private.registro_esiti_effettivi FROM PUBLIC,anon,authenticated,service_role;

-- An explicitly linked first online application must not be activated by
-- the ordinary guided staff action before the Council actually admits it.
-- Do not change the legacy approval flow with an approved legacy minute.
CREATE FUNCTION cda14_private.err003_guard_online_activation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $s$
BEGIN
 IF OLD.stato='da_perfezionare' AND NEW.stato='attiva' AND NEW.verbale_cda_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.qualifiche_associative q WHERE q.persona_id=OLD.persona_id)
 AND NOT EXISTS(SELECT 1 FROM public.adesioni a WHERE a.persona_id=OLD.persona_id AND a.id<>OLD.id AND a.stato IN ('attiva','sospesa'))
 AND EXISTS(SELECT 1 FROM public.richieste r WHERE r.persona_id=OLD.persona_id AND r.stato='approvata'
 AND (OLD.data_approvazione=r.esaminata_il OR EXISTS(SELECT 1 FROM sempl_a_private.decisioni_domanda d WHERE d.pratica_id=r.id AND d.esito->>'adesione_id'=OLD.id::text AND d.esito->>'stagione_id'=OLD.stagione_id::text AND d.esito->>'stato'='approvata')))
 THEN RAISE EXCEPTION 'Nuova domanda online: registrare prima la delibera effettiva del Consiglio' USING ERRCODE='P3902'; END IF;
 RETURN NEW;
END $s$;
REVOKE ALL ON FUNCTION cda14_private.err003_guard_online_activation() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER err003_guard_online_activation BEFORE UPDATE OF stato ON public.adesioni FOR EACH ROW EXECUTE FUNCTION cda14_private.err003_guard_online_activation();

CREATE FUNCTION cda14_private.fonte_agenda_ammissioni(p_seduta uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $s$
DECLARE s public.cda_sedute%ROWTYPE; v jsonb; n integer;
BEGIN
 SELECT * INTO STRICT s FROM public.cda_sedute WHERE id=p_seduta;
 IF s.stato NOT IN ('preparazione','convocata','in_corso') THEN RAISE EXCEPTION 'Seduta non preparabile'; END IF;
 SELECT count(*) INTO n FROM cda14_private.agenda_ammissioni WHERE seduta_id=p_seduta AND rilasciata_il IS NULL;
 IF n NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Agenda assente o troppo ampia'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'nome',concat_ws(' ',q.nome,q.cognome),'presentata_il',q.presentata_il,'stagione',q.stagione,'anagrafica',jsonb_build_object('data_nascita',p.data_nascita,'luogo_nascita',p.luogo_nascita,'codice_fiscale',p.codice_fiscale,'indirizzo',p.indirizzo,'cap',p.cap,'comune',p.comune)) ORDER BY q.cognome,q.nome,q.id),'[]') INTO v
 FROM cda14_private.coda_ammissioni(p_seduta) q JOIN cda14_private.agenda_ammissioni a ON a.adesione_id=q.id AND a.seduta_id=p_seduta AND a.rilasciata_il IS NULL AND a.impronta=q.impronta JOIN public.persone p ON p.id=q.persona_id;
 IF jsonb_array_length(v)<>n THEN RAISE EXCEPTION 'Agenda cambiata: riesaminare le domande'; END IF;
 RETURN jsonb_build_object('schema','cda-v14-agenda-source-1','seduta',to_jsonb(s),'domande',v);
END $s$;
REVOKE ALL ON FUNCTION cda14_private.fonte_agenda_ammissioni(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION cda14_private.beta_operativa(p_op text,p_args jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE v_id uuid; v_persona uuid; v_mandato uuid; v_data date; v_al date; v_ref text; v_carica text; v_pg integer; v_rows jsonb; v_s public.cda_sedute%ROWTYPE; v_a public.adesioni%ROWTYPE; v_r public.richieste%ROWTYPE; v_q public.qualifiche_associative%ROWTYPE; v_item jsonb; v_num integer; v_cat text; v_pr public.provenienza_adesioni%ROWTYPE; v_ora time; v_anno integer; v_regole uuid; v_reg cda14_private.registro_esiti_effettivi%ROWTYPE;
BEGIN
 IF NOT public.is_staff() THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 v_pg:=coalesce((p_args->>'page')::integer,1);
 IF v_pg NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Pagina non valida'; END IF;
 CASE p_op
 WHEN 'coda_ammissioni' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (SELECT * FROM cda14_private.coda_ammissioni(nullif(p_args->>'seduta_id','')::uuid) q WHERE length(coalesce(p_args->>'q',''))<=100 AND concat_ws(' ',q.cognome,q.nome) ILIKE '%'||coalesce(p_args->>'q','')||'%' ORDER BY q.cognome,q.nome,q.id OFFSET (v_pg-1)*25 LIMIT 26) x;
 WHEN 'persone' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
 SELECT id,nome,cognome FROM public.persone WHERE length(coalesce(p_args->>'q',''))<=100 AND concat_ws(' ',cognome,nome) ILIKE '%'||coalesce(p_args->>'q','')||'%' ORDER BY cognome,nome,id OFFSET (v_pg-1)*25 LIMIT 26) x;
 WHEN 'pratiche' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
 SELECT a.id,a.persona_id,p.nome,p.cognome,a.stato,pr.categoria,pr.qualifica_id,pr.presentata_il,pr.richiesta_id,
 (SELECT r.id FROM public.richieste r WHERE r.persona_id=a.persona_id AND r.stato='approvata' ORDER BY r.inviata_il DESC NULLS LAST,r.id LIMIT 1) richiesta_suggerita,
 EXISTS(SELECT 1 FROM public.cda_adesioni l WHERE l.adesione_id=a.id) legacy,
 (SELECT e.esito FROM public.cda_esiti_domande e JOIN public.cda_deliberazioni d ON d.id=e.delibera_id WHERE e.adesione_id=a.id ORDER BY d.data_delibera DESC,d.registrata_il DESC LIMIT 1) ultimo_esito
 FROM public.adesioni a JOIN public.persone p ON p.id=a.persona_id LEFT JOIN public.provenienza_adesioni pr ON pr.adesione_id=a.id
 WHERE a.stato='da_perfezionare' AND length(coalesce(p_args->>'q',''))<=100 AND concat_ws(' ',p.cognome,p.nome) ILIKE '%'||coalesce(p_args->>'q','')||'%'
 ORDER BY p.cognome,p.nome,a.id OFFSET (v_pg-1)*25 LIMIT 26) x;
 WHEN 'libro' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
 SELECT q.id,q.persona_id,p.nome,p.cognome,q.origine,q.ammessa_il,q.evidenza_ref,q.cessata_il,q.causa_cessazione,
 (SELECT e.evidenza_ref FROM public.eventi_qualifica_associativa e WHERE e.qualifica_id=q.id ORDER BY e.registrato_il DESC,e.id DESC LIMIT 1) ultima_evidenza
 FROM public.qualifiche_associative q JOIN public.persone p ON p.id=q.persona_id
 WHERE length(coalesce(p_args->>'q',''))<=100 AND concat_ws(' ',p.cognome,p.nome) ILIKE '%'||coalesce(p_args->>'q','')||'%'
 ORDER BY p.cognome,p.nome,q.id OFFSET (v_pg-1)*25 LIMIT 26) x;
 WHEN 'cariche' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO v_rows FROM (
 SELECT c.id,c.persona_id,p.nome,p.cognome,c.carica,c.dal,c.al,c.mandato_id,c.atto_nomina_ref FROM public.cda_cariche c JOIN public.persone p ON p.id=c.persona_id ORDER BY c.dal DESC,c.id OFFSET (v_pg-1)*25 LIMIT 26) x;
 WHEN 'seduta_dettaglio' THEN
 SELECT * INTO STRICT v_s FROM public.cda_sedute WHERE id=(p_args->>'id')::uuid;
 RETURN jsonb_build_object('seduta',to_jsonb(v_s),
 'assetto',(SELECT to_jsonb(a) FROM public.cda_assetti_seduta a WHERE a.seduta_id=v_s.id),
 'presenze',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.nominativo_snapshot) FROM public.cda_presenze p WHERE p.seduta_id=v_s.id),'[]'),
 'mandati',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.cognome,m.nome,m.id) FROM (SELECT m.id,m.persona_id,p.nome,p.cognome FROM public.cda_mandati m JOIN public.persone p ON p.id=m.persona_id WHERE v_s.data_seduta BETWEEN m.dal AND m.al AND (m.cessato_il IS NULL OR m.cessato_il>v_s.data_seduta)) m),'[]'),
 'cariche',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.carica,c.id) FROM (SELECT c.id,c.persona_id,c.carica,p.nome,p.cognome FROM public.cda_cariche c JOIN public.persone p ON p.id=c.persona_id WHERE c.dal<=v_s.data_seduta AND (c.al IS NULL OR c.al>=v_s.data_seduta)) c),'[]'),
 'esiti',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM (SELECT e.id,e.adesione_id,e.esito,e.favorevoli,e.contrari,e.astenuti,p.nome,p.cognome FROM public.cda_esiti_domande e JOIN public.persone p ON p.id=e.persona_id WHERE e.seduta_id=v_s.id) e),'[]'));
 WHEN 'fonte' THEN RETURN cda14_private.fonte_documento((p_args->>'id')::uuid);
 WHEN 'fonte_agenda' THEN RETURN cda14_private.fonte_agenda_ammissioni((p_args->>'id')::uuid);
 ELSE
  PERFORM public.blocco_tess_p321();
  PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
  IF (SELECT nuove_scritture FROM cda14_private.stato_operativo_lab WHERE id=true) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Scritture CdA sospese' USING ERRCODE='P3905'; END IF;
  CASE p_op
  WHEN 'riserva_ammissioni' THEN
   IF p_args->>'conferma' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Conferma necessaria'; END IF;
   RETURN cda14_private.riserva_ammissioni((p_args->>'seduta_id')::uuid,p_args->'elenco');
  WHEN 'rilascia_ammissione' THEN
   v_id:=(p_args->>'seduta_id')::uuid;
   IF p_args->>'conferma' IS DISTINCT FROM 'true' OR NOT EXISTS(SELECT 1 FROM public.cda_sedute WHERE id=v_id AND stato IN ('preparazione','convocata','in_corso')) OR EXISTS(SELECT 1 FROM public.cda_esiti_domande WHERE seduta_id=v_id AND adesione_id=(p_args->>'adesione_id')::uuid) THEN RAISE EXCEPTION 'Prenotazione non rimovibile'; END IF;
   PERFORM cda14_private.rilascia_agenda(v_id,(p_args->>'adesione_id')::uuid,'rimozione esplicita');
  WHEN 'crea_mandato' THEN
   v_persona:=(p_args->>'persona_id')::uuid; v_data:=(p_args->>'dal')::date; v_al:=(p_args->>'al')::date; v_ref:=btrim(p_args->>'atto_ref');
   IF v_data IS NULL OR v_al IS NULL OR v_al<v_data OR v_al>(v_data+interval '4 years')::date OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Mandato non documentato o date non valide'; END IF;
   IF EXISTS(SELECT 1 FROM public.cda_mandati m WHERE m.persona_id=v_persona AND m.dal<=v_al AND coalesce(m.cessato_il,m.al)>=v_data) THEN RAISE EXCEPTION 'Mandato sovrapposto'; END IF;
   INSERT INTO public.cda_mandati(persona_id,dal,al,atto_nomina_ref) VALUES(v_persona,v_data,v_al,v_ref) RETURNING id INTO v_id;
  WHEN 'cessa_mandato' THEN
   v_id:=(p_args->>'id')::uuid;v_data:=(p_args->>'data')::date;v_ref:=btrim(p_args->>'atto_ref');
   IF p_args->>'conferma' IS DISTINCT FROM 'true' OR v_data IS NULL OR v_data>(now() AT TIME ZONE 'Europe/Rome')::date OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 OR coalesce(length(btrim(p_args->>'motivo')),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Cessazione non documentata'; END IF;
   IF EXISTS(SELECT 1 FROM public.cda_deliberazioni d WHERE d.data_delibera>=v_data AND EXISTS(SELECT 1 FROM jsonb_array_elements(d.mandati_snapshot) m WHERE m->>'id'=v_id::text)) THEN RAISE EXCEPTION 'Rettifica storica separata necessaria'; END IF;
   UPDATE public.cda_mandati SET cessato_il=v_data,causa_cessazione=btrim(p_args->>'motivo') WHERE id=v_id AND cessato_il IS NULL AND v_data BETWEEN dal AND al;
   IF NOT FOUND THEN RAISE EXCEPTION 'Mandato non cessabile'; END IF;
   INSERT INTO cda14_private.eventi_mandati_beta(mandato_id,attore,data_evento,atto_ref,motivo) VALUES(v_id,auth.uid(),v_data,v_ref,btrim(p_args->>'motivo'));
  WHEN 'crea_carica' THEN
   v_persona:=(p_args->>'persona_id')::uuid; v_mandato:=nullif(p_args->>'mandato_id','')::uuid; v_data:=(p_args->>'dal')::date; v_al:=nullif(p_args->>'al','')::date; v_ref:=btrim(p_args->>'atto_ref'); v_carica:=p_args->>'carica';
   IF v_data IS NULL OR (v_al IS NOT NULL AND v_al<v_data) OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 OR v_carica IS NULL OR v_carica NOT IN ('presidente','vicepresidente','segretario','tesoriere') THEN RAISE EXCEPTION 'Carica non valida'; END IF;
   IF v_carica IN ('presidente','vicepresidente') AND NOT EXISTS(SELECT 1 FROM public.cda_mandati m WHERE m.id=v_mandato AND m.persona_id=v_persona AND v_data BETWEEN m.dal AND m.al AND v_al IS NOT NULL AND v_al<=coalesce(m.cessato_il,m.al)) THEN RAISE EXCEPTION 'Carica senza mandato documentato'; END IF;
   IF EXISTS(SELECT 1 FROM public.cda_cariche c WHERE c.carica=v_carica AND c.dal<=coalesce(v_al,'infinity'::date) AND coalesce(c.al,'infinity'::date)>=v_data) THEN RAISE EXCEPTION 'Carica sovrapposta'; END IF;
   INSERT INTO public.cda_cariche(persona_id,mandato_id,carica,dal,al,atto_nomina_ref) VALUES(v_persona,v_mandato,v_carica,v_data,v_al,v_ref) RETURNING id INTO v_id;
  WHEN 'documenta_qualifica' THEN
   v_persona:=(p_args->>'persona_id')::uuid; v_data:=nullif(p_args->>'ammessa_il','')::date; v_ref:=btrim(p_args->>'evidenza_ref');
   IF coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 OR v_data>(now() AT TIME ZONE 'Europe/Rome')::date THEN RAISE EXCEPTION 'Evidenza storica non valida'; END IF;
   INSERT INTO public.qualifiche_associative(persona_id,origine,ammessa_il,evidenza_ref) VALUES(v_persona,'storica_documentata',v_data,v_ref) RETURNING id INTO v_id;
   INSERT INTO public.eventi_qualifica_associativa(qualifica_id,tipo,data_evento,evidenza_ref) VALUES(v_id,'riconciliazione_storica',v_data,v_ref);
  WHEN 'cessa_qualifica' THEN
   v_id:=(p_args->>'id')::uuid;v_data:=(p_args->>'data')::date;v_ref:=btrim(p_args->>'atto_ref');v_cat:=p_args->>'causa';
   IF p_args->>'conferma' IS DISTINCT FROM 'true' OR v_data IS NULL OR v_data>(now() AT TIME ZONE 'Europe/Rome')::date OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 OR v_cat IS NULL OR v_cat NOT IN ('recesso','esclusione','morosita','decesso','rettifica') THEN RAISE EXCEPTION 'Cessazione non documentata'; END IF;
   SELECT * INTO STRICT v_q FROM public.qualifiche_associative WHERE id=v_id AND cessata_il IS NULL FOR UPDATE;
   IF v_q.ammessa_il IS NOT NULL AND v_data<v_q.ammessa_il THEN RAISE EXCEPTION 'Data precedente alla qualifica'; END IF;
   IF v_cat IN ('recesso','esclusione') AND (nullif(p_args->>'comunicata_il','')::date IS NULL OR v_data<nullif(p_args->>'comunicata_il','')::date+30) THEN RAISE EXCEPTION 'Termine di comunicazione non rispettato'; END IF;
   IF v_cat='esclusione' AND p_args->>'ricorso_verificato' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Verificare assenza o definizione del ricorso sospensivo'; END IF;
   IF v_cat='morosita' AND NOT EXISTS(SELECT 1 FROM cda14_private.morosita_da_segnalare m WHERE m.qualifica_id=v_id AND v_data>(m.scadenza+interval '2 months')::date) THEN RAISE EXCEPTION 'Morosita oltre due mesi non verificata'; END IF;
   UPDATE public.qualifiche_associative SET cessata_il=v_data,causa_cessazione=v_cat WHERE id=v_id;
   INSERT INTO public.eventi_qualifica_associativa(qualifica_id,tipo,data_evento,evidenza_ref) VALUES(v_id,CASE WHEN v_cat='morosita' THEN 'decadenza' ELSE v_cat END,v_data,v_ref);
   -- Nessun aggiornamento automatico delle adesioni annuali, tessere o accessi sportivi.
  WHEN 'classifica' THEN
   v_id:=(p_args->>'adesione_id')::uuid; v_cat:=p_args->>'categoria'; v_ref:=btrim(p_args->>'evidenza_ref'); v_data:=nullif(p_args->>'presentata_il','')::date;
   IF v_cat IS NULL OR v_cat NOT IN ('nuova_online','nuova_manualizzata','rinnovo','storica') OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Classificazione non documentata'; END IF;
   SELECT * INTO STRICT v_a FROM public.adesioni WHERE id=v_id FOR UPDATE;
   IF v_a.stato<>'da_perfezionare' THEN RAISE EXCEPTION 'Pratica non in attesa'; END IF;
   IF v_cat='nuova_manualizzata' AND EXISTS(SELECT 1 FROM public.richieste r WHERE r.persona_id=v_a.persona_id AND r.stato='approvata') THEN RAISE EXCEPTION 'Domanda online presente: usare la classificazione online o riconciliare il caso'; END IF;
   IF v_cat='nuova_online' THEN
    SELECT * INTO STRICT v_r FROM public.richieste WHERE id=(p_args->>'richiesta_id')::uuid AND persona_id=v_a.persona_id AND stato='approvata' FOR UPDATE;
    IF v_r.inviata_il IS NULL THEN RAISE EXCEPTION 'Data richiesta non disponibile'; END IF;
    v_data:=(v_r.inviata_il AT TIME ZONE 'Europe/Rome')::date;
   ELSIF v_cat='nuova_manualizzata' AND v_data IS NULL THEN RAISE EXCEPTION 'Data di presentazione obbligatoria';
   ELSIF v_cat IN ('storica','rinnovo') THEN
    SELECT * INTO STRICT v_q FROM public.qualifiche_associative WHERE persona_id=v_a.persona_id AND cessata_il IS NULL AND (ammessa_il IS NULL OR ammessa_il<=(now() AT TIME ZONE 'Europe/Rome')::date);
   END IF;
   IF v_data>(now() AT TIME ZONE 'Europe/Rome')::date THEN RAISE EXCEPTION 'Data futura'; END IF;
   INSERT INTO public.provenienza_adesioni(adesione_id,richiesta_id,qualifica_id,categoria,evidenza_ref,presentata_il) VALUES(v_id,v_r.id,v_q.id,v_cat,v_ref,v_data)
   ON CONFLICT(adesione_id) DO UPDATE SET richiesta_id=excluded.richiesta_id,qualifica_id=excluded.qualifica_id,categoria=excluded.categoria,evidenza_ref=excluded.evidenza_ref,presentata_il=excluded.presentata_il;
  WHEN 'crea_seduta' THEN
   v_data:=(p_args->>'data_seduta')::date; v_ref:=btrim(p_args->>'verifica_ref'); v_num:=(p_args->>'eletti')::integer;
   IF v_data IS NULL OR v_data<DATE '2024-04-16' OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 OR v_num IS NULL OR v_num NOT IN (3,5,7) THEN RAISE EXCEPTION 'Assetto o data non validi'; END IF;
   SELECT id INTO STRICT v_regole FROM public.cda_regole_versioni WHERE codice='STATUTO-2024-04-16' AND fonte_sha256='8a70618930c4adf30d0de6a5e847fdf77bd9dbafaab548f5b7f15888ca10f9ac';
   INSERT INTO public.cda_sedute(data_seduta,modalita,luogo,periodo_dal,periodo_al,regole_id) VALUES(v_data,p_args->>'modalita',nullif(btrim(p_args->>'luogo'),''),nullif(p_args->>'periodo_dal','')::date,nullif(p_args->>'periodo_al','')::date,v_regole) RETURNING id INTO v_id;
   INSERT INTO public.cda_assetti_seduta(seduta_id,eletti,verifica_ref,ordinaria_autorizzata) VALUES(v_id,v_num,v_ref,true);
  WHEN 'convoca_seduta' THEN
   v_id:=(p_args->>'id')::uuid;v_ref:=btrim(p_args->>'atto_ref');
   IF coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Convocazione non documentata'; END IF;
   UPDATE public.cda_sedute SET stato='convocata' WHERE id=v_id AND stato='preparazione';
   IF NOT FOUND THEN RAISE EXCEPTION 'Seduta non convocabile'; END IF;
   INSERT INTO cda14_private.eventi_sedute_beta(seduta_id,tipo,attore,evidenza_ref) VALUES(v_id,'convocazione',auth.uid(),v_ref);
  WHEN 'annulla_seduta' THEN
   v_id:=(p_args->>'id')::uuid;v_ref:=btrim(p_args->>'atto_ref');
   IF p_args->>'conferma' IS DISTINCT FROM 'true' OR coalesce(length(v_ref),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Annullamento non documentato'; END IF;
   UPDATE public.cda_sedute SET stato='annullata' WHERE id=v_id AND stato IN ('preparazione','convocata','in_corso') AND NOT EXISTS(SELECT 1 FROM public.cda_deliberazioni WHERE seduta_id=v_id);
   IF NOT FOUND THEN RAISE EXCEPTION 'Seduta non annullabile'; END IF;
   INSERT INTO cda14_private.eventi_sedute_beta(seduta_id,tipo,attore,evidenza_ref) VALUES(v_id,'annullamento',auth.uid(),v_ref);
   PERFORM cda14_private.rilascia_agenda(v_id,NULL,'seduta annullata');
  WHEN 'salva_presenze' THEN
   v_id:=(p_args->>'id')::uuid;
   SELECT * INTO STRICT v_s FROM public.cda_sedute WHERE id=v_id FOR UPDATE;
   IF v_s.stato NOT IN ('preparazione','convocata','in_corso') OR EXISTS(SELECT 1 FROM public.cda_deliberazioni WHERE seduta_id=v_id) OR jsonb_typeof(p_args->'presenze') IS DISTINCT FROM 'array' OR jsonb_array_length(p_args->'presenze') NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Presenze non modificabili'; END IF;
   DELETE FROM public.cda_presenze WHERE seduta_id=v_id;
   FOR v_item IN SELECT value FROM jsonb_array_elements(p_args->'presenze') LOOP
    v_persona:=(v_item->>'persona_id')::uuid;
    SELECT id INTO v_mandato FROM public.cda_mandati WHERE persona_id=v_persona AND v_s.data_seduta BETWEEN dal AND al AND (cessato_il IS NULL OR cessato_il>v_s.data_seduta);
    INSERT INTO public.cda_presenze(seduta_id,persona_id,mandato_id,nominativo_snapshot,cariche_snapshot,presenza,diritto_voto,presiede,verbalizza)
    SELECT v_id,p.id, v_mandato,concat_ws(' ',p.nome,p.cognome),ARRAY(SELECT c.carica FROM public.cda_cariche c WHERE c.persona_id=p.id AND c.dal<=v_s.data_seduta AND (c.al IS NULL OR c.al>=v_s.data_seduta) ORDER BY c.carica),v_item->>'presenza',v_mandato IS NOT NULL,coalesce((v_item->>'presiede')::boolean,false),coalesce((v_item->>'verbalizza')::boolean,false) FROM public.persone p WHERE p.id=v_persona;
    IF NOT FOUND THEN RAISE EXCEPTION 'Persona non disponibile'; END IF;
   END LOOP;
  WHEN 'apri_seduta' THEN
   v_id:=(p_args->>'id')::uuid; v_ora:=(p_args->>'ora')::time;
   UPDATE public.cda_sedute SET stato='in_corso',ora_apertura=v_ora WHERE id=v_id AND stato IN ('preparazione','convocata') AND data_seduta<=(now() AT TIME ZONE 'Europe/Rome')::date AND v_ora IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'Seduta non apribile'; END IF;
  WHEN 'delibera' THEN
   IF p_args->>'conferma' IS DISTINCT FROM 'true' OR p_args->>'modo' IS NULL OR p_args->>'modo' NOT IN ('in_seduta','seduta_gia_avvenuta') OR coalesce(length(btrim(p_args->>'atto_ref')),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Confermare esiti e voti effettivi e indicare il riferimento documentale'; END IF;
   SELECT * INTO v_reg FROM cda14_private.registro_esiti_effettivi WHERE delibera_id=(p_args->>'operazione_id')::uuid;
   IF FOUND THEN
    IF (v_reg.modo,v_reg.atto_ref) IS DISTINCT FROM (p_args->>'modo',btrim(p_args->>'atto_ref')) THEN RAISE EXCEPTION 'Operazione riutilizzata con riferimento diverso'; END IF;
    v_id:=cda14_private.registra_delibera((p_args->>'operazione_id')::uuid,(p_args->>'seduta_id')::uuid,p_args->'esiti');
    RETURN jsonb_build_object('id',v_id,'ripetizione',true);
   END IF;
   IF EXISTS(SELECT 1 FROM public.cda_deliberazioni WHERE id=(p_args->>'operazione_id')::uuid) THEN RAISE EXCEPTION 'Delibera storica già registrata'; END IF;
   -- Existing engine is idempotent on operation UUID. Preserve an exact retry even after agenda release.
   IF NOT EXISTS(SELECT 1 FROM public.cda_deliberazioni WHERE id=(p_args->>'operazione_id')::uuid) THEN
    LOCK TABLE public.richieste,public.adesioni,public.persone,public.stagioni,public.provenienza_adesioni,public.cda_adesioni,public.cda_esiti_domande,public.qualifiche_associative IN SHARE ROW EXCLUSIVE MODE NOWAIT;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_args->'esiti') z JOIN public.adesioni a ON a.id=(z->>'adesione_id')::uuid JOIN cda14_private.agenda_ammissioni ag ON ag.persona_id=a.persona_id AND ag.rilasciata_il IS NULL WHERE ag.seduta_id<>(p_args->>'seduta_id')::uuid OR ag.adesione_id<>a.id) THEN RAISE EXCEPTION 'Domanda riservata a un’altra seduta'; END IF;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_args->'esiti') z JOIN public.provenienza_adesioni pr ON pr.adesione_id=(z->>'adesione_id')::uuid WHERE pr.categoria='nuova_online' AND NOT EXISTS(SELECT 1 FROM cda14_private.coda_ammissioni((p_args->>'seduta_id')::uuid) q JOIN cda14_private.agenda_ammissioni ag ON ag.adesione_id=q.id AND ag.seduta_id=(p_args->>'seduta_id')::uuid AND ag.rilasciata_il IS NULL AND ag.impronta=q.impronta WHERE q.id=pr.adesione_id)) THEN RAISE EXCEPTION 'Riesaminare e riservare la domanda online prima di registrare'; END IF;
   END IF;
   v_id:=cda14_private.registra_delibera((p_args->>'operazione_id')::uuid,(p_args->>'seduta_id')::uuid,p_args->'esiti');
   INSERT INTO cda14_private.registro_esiti_effettivi(delibera_id,modo,atto_ref,attore) VALUES(v_id,p_args->>'modo',btrim(p_args->>'atto_ref'),auth.uid());
   -- Qualification/book and the exact annual adhesion become effective together.
   -- Existing CdA, legacy and SEMPL guards still run; never touch fees, cards or certificates.
   IF EXISTS(SELECT 1 FROM public.cda_esiti_domande e JOIN public.cda_deliberazioni d ON d.id=e.delibera_id JOIN public.adesioni a ON a.id=e.adesione_id JOIN public.stagioni st ON st.id=a.stagione_id WHERE e.delibera_id=v_id AND e.esito='ammessa' AND (a.stato<>'da_perfezionare' OR d.data_delibera NOT BETWEEN st.dal AND st.al)) THEN RAISE EXCEPTION 'Stagione o adesione non coerente con la data effettiva; riconciliare prima di registrare'; END IF;
   UPDATE public.adesioni a SET stato='attiva'
   FROM public.cda_esiti_domande e WHERE e.delibera_id=v_id AND e.esito='ammessa' AND e.adesione_id=a.id AND a.persona_id=e.persona_id AND a.stato='da_perfezionare';
   GET DIAGNOSTICS v_num=ROW_COUNT;
   IF v_num<>(SELECT count(*) FROM public.cda_esiti_domande WHERE delibera_id=v_id AND esito='ammessa') THEN RAISE EXCEPTION 'Attivazione atomica non verificata'; END IF;
   FOR v_item IN SELECT value FROM jsonb_array_elements(p_args->'esiti') LOOP
    PERFORM cda14_private.rilascia_agenda((p_args->>'seduta_id')::uuid,(v_item->>'adesione_id')::uuid,'esito registrato');
   END LOOP;
  WHEN 'chiudi_seduta' THEN
   v_id:=(p_args->>'id')::uuid; v_ora:=(p_args->>'ora')::time;
   SELECT * INTO STRICT v_s FROM public.cda_sedute WHERE id=v_id FOR UPDATE;
   IF v_s.stato<>'in_corso' OR v_s.ora_apertura IS NULL OR v_ora IS NULL OR v_ora<v_s.ora_apertura OR NOT EXISTS(SELECT 1 FROM public.cda_deliberazioni WHERE seduta_id=v_id) THEN RAISE EXCEPTION 'Seduta non chiudibile'; END IF;
   v_anno:=extract(year from v_s.data_seduta)::integer;
   SELECT coalesce(max(numero_progressivo),0)+1 INTO v_num FROM public.cda_sedute WHERE anno=v_anno;
   UPDATE public.cda_sedute SET stato='conclusa',ora_chiusura=v_ora,anno=v_anno,numero_progressivo=v_num WHERE id=v_id;
   PERFORM cda14_private.rilascia_agenda(v_id,NULL,'seduta conclusa senza esito per la domanda');
  ELSE RAISE EXCEPTION 'Operazione non autorizzata' USING ERRCODE='42501';
  END CASE;
  RETURN jsonb_build_object('id',v_id);
 END CASE;
 RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(value ORDER BY ord) FROM jsonb_array_elements(v_rows) WITH ORDINALITY t(value,ord) WHERE ord<=25),'[]'),'more',jsonb_array_length(v_rows)>25,'page',v_pg);
END $f$;
CREATE OR REPLACE FUNCTION cda14_private.beta_authenticated(p_op text,p_args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE v_jwt jsonb:=auth.jwt(); v_actor uuid:=auth.uid(); v_session uuid; v_scope jsonb;
BEGIN
 IF v_actor IS NULL OR v_jwt->>'role' IS DISTINCT FROM 'authenticated' OR v_jwt->>'sub' IS DISTINCT FROM v_actor::text OR coalesce(v_jwt->>'session_id','') !~ '^[0-9a-fA-F-]{36}$' OR jsonb_typeof(p_args) IS DISTINCT FROM 'object' OR length(p_args::text)>100000 THEN RAISE EXCEPTION 'Sessione o argomenti non validi' USING ERRCODE='42501'; END IF;
 v_session:=(v_jwt->>'session_id')::uuid;
 IF p_op='prepara_avvisi' THEN
  v_scope:=cda14_private.gateway_h4(v_actor,v_session,'scope','{}'::jsonb);
  IF v_scope->>'staff' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  RETURN cda14_private.genera_avvisi_beta();
 END IF;
 IF p_op IN ('scope','conferme','rigetti','morosita','mandati','ricorsi_staff','rigetti_staff','sedute','prepara_avvisi','ricorso_online','ricorso_scritto','esito_ricorso') THEN
  RETURN cda14_private.gateway_h4(v_actor,v_session,p_op,p_args);
 END IF;
 IF p_op NOT IN ('coda_ammissioni','riserva_ammissioni','rilascia_ammissione','persone','pratiche','libro','cariche','seduta_dettaglio','fonte','fonte_agenda','crea_mandato','cessa_mandato','crea_carica','documenta_qualifica','cessa_qualifica','classifica','crea_seduta','convoca_seduta','annulla_seduta','salva_presenze','apri_seduta','delibera','chiudi_seduta') THEN RAISE EXCEPTION 'Operazione non autorizzata' USING ERRCODE='42501'; END IF;
 v_scope:=cda14_private.gateway_h4(v_actor,v_session,'scope','{}'::jsonb);
 IF v_scope->>'staff' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 RETURN cda14_private.beta_operativa(p_op,p_args);
END $f$;
COMMIT;
