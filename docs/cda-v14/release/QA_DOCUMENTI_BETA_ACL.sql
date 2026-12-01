BEGIN;
DO $guard$ BEGIN IF (SELECT count(*) FROM supabase_migrations.schema_migrations)<>54 OR EXISTS(SELECT 1 FROM auth.users) OR EXISTS(SELECT 1 FROM public.persone) OR EXISTS(SELECT 1 FROM public.cda_esiti_domande) THEN RAISE EXCEPTION 'LAB non esclusivo'; END IF; END $guard$;
-- Candidato release: applicare dopo schema CDA adattato; non eseguire sul DB popolato senza 01_SCHEMA_BETA.

CREATE FUNCTION cda14_private.beta_operativa(p_op text,p_args jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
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
END $f$;
REVOKE ALL ON FUNCTION cda14_private.beta_operativa(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION cda14_private.beta_authenticated(p_op text,p_args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE v_jwt jsonb:=auth.jwt(); v_actor uuid:=auth.uid(); v_session uuid; v_scope jsonb;
BEGIN
 IF v_actor IS NULL OR v_jwt->>'role' IS DISTINCT FROM 'authenticated' OR v_jwt->>'sub' IS DISTINCT FROM v_actor::text OR coalesce(v_jwt->>'session_id','') !~ '^[0-9a-fA-F-]{36}$' OR jsonb_typeof(p_args) IS DISTINCT FROM 'object' OR length(p_args::text)>100000 THEN RAISE EXCEPTION 'Sessione o argomenti non validi' USING ERRCODE='42501'; END IF;
 v_session:=(v_jwt->>'session_id')::uuid;
 IF p_op IN ('scope','conferme','rigetti','morosita','mandati','ricorsi_staff','rigetti_staff','sedute','prepara_avvisi','ricorso_online','ricorso_scritto','esito_ricorso') THEN
  RETURN cda14_private.gateway_h4(v_actor,v_session,p_op,p_args);
 END IF;
 IF p_op NOT IN ('persone','pratiche','cariche','seduta_dettaglio','fonte','crea_mandato','crea_carica','documenta_qualifica','classifica','crea_seduta','salva_presenze','apri_seduta','delibera','chiudi_seduta') THEN RAISE EXCEPTION 'Operazione non autorizzata' USING ERRCODE='42501'; END IF;
 v_scope:=cda14_private.gateway_h4(v_actor,v_session,'scope','{}'::jsonb);
 IF v_scope->>'staff' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 RETURN cda14_private.beta_operativa(p_op,p_args);
END $f$;
REVOKE ALL ON FUNCTION cda14_private.beta_authenticated(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA cda14_private TO authenticated;
GRANT EXECUTE ON FUNCTION cda14_private.beta_authenticated(text,jsonb) TO authenticated;
CREATE FUNCTION public.cda_beta(p_op text,p_args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $f$
 SELECT cda14_private.beta_authenticated(p_op,p_args);
$f$;
REVOKE ALL ON FUNCTION public.cda_beta(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.cda_beta(text,jsonb) TO authenticated;

INSERT INTO public.cda_regole_versioni(codice,fonte_ref,fonte_sha256,regole)
SELECT 'STATUTO-2024-04-16','Statuto ASD 16/04/2024, artt. 8, 18, 20, 21, 24','8a70618930c4adf30d0de6a5e847fdf77bd9dbafaab548f5b7f15888ca10f9ac',
'{"quorum":"maggioranza_consiglieri_in_carica","maggioranza":"maggioranza_presenti","efficacia":"data_delibera","eletti":[3,5,7],"mandato_anni":4,"fonte":"statuto_2024.pdf"}'::jsonb
WHERE NOT EXISTS(SELECT 1 FROM public.cda_regole_versioni WHERE codice='STATUTO-2024-04-16');


ALTER TABLE public.cda_esiti_domande ADD COLUMN nominativo_snapshot text NOT NULL CHECK(length(btrim(nominativo_snapshot))>0);
CREATE OR REPLACE FUNCTION cda14_private.registra_delibera(p_operazione uuid, p_seduta uuid, p_esiti jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE s public.cda_sedute%ROWTYPE; a public.cda_assetti_seduta%ROWTYPE; d public.cda_deliberazioni%ROWTYPE;
 x jsonb; pr public.provenienza_adesioni%ROWTYPE; ad public.adesioni%ROWTYPE; rq public.richieste%ROWTYPE;
 v_id uuid; v_q uuid; v_esito text; v_motivo text; v_voti jsonb; v_attivi uuid[]; v_presenti uuid[];
 v_presiede uuid; v_verbalizza uuid; v_presidente uuid; n integer; np integer; nf integer; nc integer; na integer; v_count integer; v_snapshot jsonb; v_regole jsonb; v_mandati jsonb; v_cariche jsonb; v_domanda_il date;
BEGIN
 IF p_operazione IS NULL OR p_seduta IS NULL OR p_esiti IS NULL OR jsonb_typeof(p_esiti)<>'array' THEN RAISE EXCEPTION 'Parametri CDA non validi'; END IF;
 IF jsonb_array_length(p_esiti) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Da 1 a 100 esiti'; END IF;
 -- Lock legacy first, then serialize the laboratory motor and freeze its inputs.
 PERFORM public.blocco_tess_p321();
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 SELECT * INTO d FROM public.cda_deliberazioni WHERE id=p_operazione;
 IF FOUND THEN
  IF d.seduta_id=p_seduta AND d.payload=p_esiti THEN RETURN d.id; END IF;
  RAISE EXCEPTION 'Chiave di operazione riutilizzata con contenuto diverso';
 END IF;
 LOCK TABLE public.cda_mandati,public.cda_cariche,public.cda_presenze,public.cda_regole_versioni,public.cda_assetti_seduta IN SHARE MODE;
 SELECT * INTO STRICT s FROM public.cda_sedute WHERE id=p_seduta FOR UPDATE;
 IF s.stato<>'in_corso' OR s.data_seduta<DATE '2024-04-16' OR s.data_seduta>(now() AT TIME ZONE 'Europe/Rome')::date THEN RAISE EXCEPTION 'Seduta non deliberabile'; END IF;
 SELECT * INTO STRICT a FROM public.cda_assetti_seduta WHERE seduta_id=s.id;
 IF NOT EXISTS(SELECT 1 FROM public.cda_regole_versioni WHERE id=s.regole_id AND codice='STATUTO-2024-04-16') THEN RAISE EXCEPTION 'Versione statutaria non supportata'; END IF;
 SELECT array_agg(DISTINCT persona_id ORDER BY persona_id),count(*) INTO v_attivi,v_count
 FROM public.cda_mandati WHERE dal<=s.data_seduta AND al>=s.data_seduta AND (cessato_il IS NULL OR cessato_il>s.data_seduta);
 n:=coalesce(cardinality(v_attivi),0);
 IF v_count<>n OR n>a.eletti OR n<a.eletti/2+1 THEN RAISE EXCEPTION 'Mandati sovrapposti o Consiglio non deliberante'; END IF;
 -- Exactly one presence row per currently serving councillor, even if absent.
 IF EXISTS(SELECT 1 FROM unnest(v_attivi) t(id) WHERE NOT EXISTS(SELECT 1 FROM public.cda_presenze p WHERE p.seduta_id=s.id AND p.persona_id=t.id AND p.diritto_voto)) THEN RAISE EXCEPTION 'Presenze incomplete'; END IF;
 IF EXISTS(SELECT 1 FROM public.cda_presenze p WHERE p.seduta_id=s.id AND p.diritto_voto AND NOT EXISTS(SELECT 1 FROM public.cda_mandati m WHERE m.id=p.mandato_id AND m.persona_id=p.persona_id AND m.dal<=s.data_seduta AND m.al>=s.data_seduta AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta))) THEN RAISE EXCEPTION 'Mandato non valido alla seduta'; END IF;
 SELECT array_agg(persona_id ORDER BY persona_id) INTO v_presenti FROM public.cda_presenze WHERE seduta_id=s.id AND diritto_voto AND presenza='presente';
 np:=coalesce(cardinality(v_presenti),0);
 IF np<n/2+1 THEN RAISE EXCEPTION 'Quorum costitutivo insufficiente'; END IF;
 SELECT persona_id INTO STRICT v_presiede FROM public.cda_presenze WHERE seduta_id=s.id AND presiede;
 SELECT persona_id INTO STRICT v_verbalizza FROM public.cda_presenze WHERE seduta_id=s.id AND verbalizza;
 SELECT c.persona_id INTO STRICT v_presidente FROM public.cda_cariche c JOIN public.cda_mandati m ON m.id=c.mandato_id WHERE c.carica='presidente' AND c.dal<=s.data_seduta AND (c.al IS NULL OR c.al>=s.data_seduta) AND m.persona_id=ANY(v_attivi) AND m.dal<=s.data_seduta AND m.al>=s.data_seduta AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta);
 IF v_presiede<>v_presidente AND (v_presidente=ANY(v_presenti) OR NOT EXISTS(SELECT 1 FROM public.cda_cariche c JOIN public.cda_mandati m ON m.id=c.mandato_id WHERE c.carica='vicepresidente' AND c.persona_id=v_presiede AND c.dal<=s.data_seduta AND (c.al IS NULL OR c.al>=s.data_seduta) AND m.dal<=s.data_seduta AND m.al>=s.data_seduta AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta))) THEN RAISE EXCEPTION 'Presidenza non verificata'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cda_cariche c WHERE c.carica='segretario' AND c.persona_id=v_verbalizza AND c.dal<=s.data_seduta AND (c.al IS NULL OR c.al>=s.data_seduta)) THEN RAISE EXCEPTION 'Segretario o sostituzione da verificare'; END IF;
 SELECT jsonb_agg(to_jsonb(p) ORDER BY persona_id) INTO v_snapshot FROM public.cda_presenze p WHERE seduta_id=s.id;
 SELECT to_jsonb(rv) INTO STRICT v_regole FROM public.cda_regole_versioni rv WHERE id=s.regole_id;
 SELECT jsonb_agg(to_jsonb(m) ORDER BY persona_id,id) INTO v_mandati FROM public.cda_mandati m WHERE dal<=s.data_seduta AND al>=s.data_seduta AND (cessato_il IS NULL OR cessato_il>s.data_seduta);
 SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY persona_id,id),'[]'::jsonb) INTO v_cariche FROM public.cda_cariche c WHERE dal<=s.data_seduta AND (al IS NULL OR al>=s.data_seduta);
 IF EXISTS(SELECT 1 FROM public.cda_deliberazioni x WHERE x.seduta_id=s.id AND (x.regole_id<>s.regole_id OR x.data_delibera<>s.data_seduta OR x.regole_snapshot IS DISTINCT FROM v_regole OR x.mandati_snapshot IS DISTINCT FROM v_mandati OR x.cariche_snapshot IS DISTINCT FROM v_cariche OR x.assetto_snapshot IS DISTINCT FROM to_jsonb(a))) THEN RAISE EXCEPTION 'Assetto o regole modificati dopo la prima delibera'; END IF;
 INSERT INTO public.cda_deliberazioni(id,seduta_id,data_delibera,regole_id,in_carica,presenti,assetto_snapshot,presenze_snapshot,payload,regole_snapshot,mandati_snapshot,cariche_snapshot)
 VALUES(p_operazione,s.id,s.data_seduta,s.regole_id,n,np,to_jsonb(a),v_snapshot,p_esiti,v_regole,v_mandati,v_cariche);
 FOR x IN SELECT value FROM jsonb_array_elements(p_esiti) LOOP
  IF jsonb_typeof(x)<>'object' OR NOT (x ?& ARRAY['adesione_id','esito','voti']) THEN RAISE EXCEPTION 'Esito incompleto'; END IF;
  v_id:=(x->>'adesione_id')::uuid; v_esito:=x->>'esito'; v_motivo:=nullif(btrim(x->>'motivazione'),''); v_voti:=x->'voti'; v_q:=NULL;
  IF v_esito IS NULL OR v_esito NOT IN ('ammessa','respinta','rinviata') OR jsonb_typeof(v_voti) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Esito o voti non validi'; END IF;
  IF v_esito='respinta' AND v_motivo IS NULL THEN RAISE EXCEPTION 'Rigetto da motivare'; END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(v_voti))<>np OR EXISTS(SELECT 1 FROM unnest(v_presenti) t(id) WHERE NOT (v_voti ? t.id::text)) OR EXISTS(SELECT 1 FROM jsonb_each_text(v_voti) t WHERE value IS NULL OR value NOT IN ('favorevole','contrario','astenuto')) THEN RAISE EXCEPTION 'Voti non corrispondenti ai presenti'; END IF;
  SELECT count(*) FILTER(WHERE value='favorevole'),count(*) FILTER(WHERE value='contrario'),count(*) FILTER(WHERE value='astenuto') INTO nf,nc,na FROM jsonb_each_text(v_voti);
  -- Votes refer to the explicitly selected motion: admission, rejection or postponement.
  IF nf<np/2+1 THEN RAISE EXCEPTION 'Maggioranza deliberativa insufficiente'; END IF;
  SELECT * INTO STRICT ad FROM public.adesioni WHERE id=v_id FOR UPDATE;
  SELECT * INTO STRICT pr FROM public.provenienza_adesioni WHERE adesione_id=v_id FOR UPDATE;
  PERFORM 1 FROM public.persone WHERE id=ad.persona_id FOR UPDATE;
  IF ad.stato<>'da_perfezionare' OR ad.verbale_cda_id IS NOT NULL OR pr.categoria NOT IN ('nuova_online','nuova_manualizzata') OR pr.qualifica_id IS NOT NULL THEN RAISE EXCEPTION 'Pratica non deliberabile'; END IF;
  IF pr.richiesta_id IS NOT NULL THEN
   SELECT * INTO STRICT rq FROM public.richieste WHERE id=pr.richiesta_id FOR UPDATE;
   IF rq.persona_id IS DISTINCT FROM ad.persona_id OR rq.stato<>'approvata' OR coalesce(rq.versione_statuto,'') LIKE 'TEST-COLLAUDO-%' OR coalesce(rq.versione_privacy,'') LIKE 'TEST-COLLAUDO-%' OR coalesce(rq.immagini_versione,'') LIKE 'TEST-COLLAUDO-%' THEN RAISE EXCEPTION 'Richiesta incoerente o di collaudo'; END IF;
  END IF;
  v_domanda_il:=pr.presentata_il;
  IF pr.richiesta_id IS NOT NULL THEN
   IF rq.inviata_il IS NULL OR (v_domanda_il IS NOT NULL AND v_domanda_il<>(rq.inviata_il AT TIME ZONE 'Europe/Rome')::date) THEN RAISE EXCEPTION 'Data di presentazione online non verificata'; END IF;
   v_domanda_il:=(rq.inviata_il AT TIME ZONE 'Europe/Rome')::date;
  END IF;
  IF v_domanda_il IS NULL OR v_domanda_il>s.data_seduta THEN RAISE EXCEPTION 'Data di presentazione assente o successiva alla delibera'; END IF;
  IF EXISTS(SELECT 1 FROM public.qualifiche_associative q WHERE q.persona_id=ad.persona_id AND (q.cessata_il IS NULL OR q.cessata_il>=s.data_seduta)) OR EXISTS(SELECT 1 FROM public.adesioni old WHERE old.persona_id=ad.persona_id AND old.id<>ad.id AND old.stato IN ('attiva','sospesa')) THEN RAISE EXCEPTION 'Posizione associativa preesistente da riconciliare'; END IF;
  IF EXISTS(SELECT 1 FROM public.cda_esiti_domande e WHERE (e.adesione_id=ad.id OR (pr.richiesta_id IS NOT NULL AND e.richiesta_id=pr.richiesta_id)) AND (e.esito IN ('ammessa','respinta') OR e.seduta_id=s.id)) THEN RAISE EXCEPTION 'Domanda già deliberata'; END IF;
  IF v_esito='ammessa' THEN
   INSERT INTO public.qualifiche_associative(persona_id,origine,ammessa_il,evidenza_ref) VALUES(ad.persona_id,'delibera',s.data_seduta,'CDA:'||p_operazione::text) RETURNING id INTO v_q;
   INSERT INTO public.eventi_qualifica_associativa(qualifica_id,tipo,data_evento,evidenza_ref) VALUES(v_q,'ammissione',s.data_seduta,'CDA:'||p_operazione::text);
   UPDATE public.provenienza_adesioni SET qualifica_id=v_q WHERE adesione_id=ad.id;
  END IF;
  INSERT INTO public.cda_esiti_domande(delibera_id,seduta_id,adesione_id,richiesta_id,persona_id,esito,motivazione,voti,favorevoli,contrari,astenuti,qualifica_id,presentata_il,nominativo_snapshot) VALUES(p_operazione,s.id,ad.id,pr.richiesta_id,ad.persona_id,v_esito,v_motivo,v_voti,nf,nc,na,v_q,v_domanda_il,(SELECT concat_ws(' ',p.nome,p.cognome) FROM public.persone p WHERE p.id=ad.persona_id));
 END LOOP;
 RETURN p_operazione;
END $function$;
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
 SELECT jsonb_build_object('schema','cda-v14-doc-source-1','seduta',to_jsonb(s),
 'deliberazioni',(SELECT jsonb_agg(jsonb_build_object('id',d.id,'data',d.data_delibera,'in_carica',d.in_carica,'presenti',d.presenti,'presenze',d.presenze_snapshot,'regole',d.regole_snapshot,'esiti',(SELECT jsonb_agg(jsonb_build_object('id',e.id,'persona_id',e.persona_id,'nome',e.nominativo_snapshot,'presentata_il',e.presentata_il,'esito',e.esito,'motivazione',e.motivazione,'favorevoli',e.favorevoli,'contrari',e.contrari,'astenuti',e.astenuti,'voti',e.voti,'qualifica_id',e.qualifica_id,'efficacia',CASE WHEN e.esito='ammessa' THEN d.data_delibera END) ORDER BY e.id) FROM public.cda_esiti_domande e WHERE e.delibera_id=d.id)) ORDER BY d.registrata_il,d.id) FROM public.cda_deliberazioni d WHERE d.seduta_id=s.id)) INTO v;
 RETURN v;
END $function$;

CREATE TABLE cda14_private.renderer_key_beta(id boolean PRIMARY KEY DEFAULT true CHECK(id),secret bytea NOT NULL CHECK(octet_length(secret)=32));
CREATE TABLE cda14_private.file_beta(
 versione_id uuid NOT NULL REFERENCES cda14_private.documenti_versioni(id),
 formato text NOT NULL CHECK(formato IN ('docx','pdf')),
 bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 1 AND 1048576),
 sha256 text NOT NULL CHECK(sha256=encode(sha256(bytes),'hex')),
 dimensione integer NOT NULL CHECK(dimensione=octet_length(bytes)),
 PRIMARY KEY(versione_id,formato)
);
CREATE TABLE cda14_private.conferme_beta(
 versione_id uuid PRIMARY KEY REFERENCES cda14_private.documenti_versioni(id),
 utente_id uuid NOT NULL, persona_id uuid NOT NULL REFERENCES public.persone(id), sessione_id uuid NOT NULL,
 pdf_sha256 text NOT NULL CHECK(pdf_sha256~'^[0-9a-f]{64}$'), fonte_sha256 text NOT NULL CHECK(fonte_sha256~'^[0-9a-f]{64}$'),
 confermata_il timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE cda14_private.copie_beta(
 versione_id uuid PRIMARY KEY REFERENCES cda14_private.conferme_beta(versione_id),
 bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 1 AND 1048576),
 sha256 text NOT NULL CHECK(sha256=encode(sha256(bytes),'hex')),
 dimensione integer NOT NULL CHECK(dimensione=octet_length(bytes)),
 originale_sha256 text NOT NULL CHECK(originale_sha256~'^[0-9a-f]{64}$'),
 oscurata boolean NOT NULL, motivo text,
 predisposta_da uuid NOT NULL, predisposta_il timestamptz NOT NULL DEFAULT now(),
 CHECK((NOT oscurata AND motivo IS NULL AND sha256=originale_sha256) OR (oscurata AND nullif(btrim(motivo),'') IS NOT NULL AND sha256<>originale_sha256))
);
CREATE TABLE cda14_private.pubblicazioni_beta(
 versione_id uuid PRIMARY KEY REFERENCES cda14_private.copie_beta(versione_id),
 copia_sha256 text NOT NULL CHECK(copia_sha256~'^[0-9a-f]{64}$'),
 pubblicata_da uuid NOT NULL,pubblicata_il timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cda14_private.renderer_key_beta ENABLE ROW LEVEL SECURITY;
ALTER TABLE cda14_private.file_beta ENABLE ROW LEVEL SECURITY;
ALTER TABLE cda14_private.conferme_beta ENABLE ROW LEVEL SECURITY;
ALTER TABLE cda14_private.copie_beta ENABLE ROW LEVEL SECURITY;
ALTER TABLE cda14_private.pubblicazioni_beta ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cda14_private.renderer_key_beta,cda14_private.file_beta,cda14_private.conferme_beta,cda14_private.copie_beta,cda14_private.pubblicazioni_beta FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER cda14_arresto_file_beta BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.file_beta FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_conferme_beta BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.conferme_beta FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_copie_beta BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.copie_beta FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_pubblicazioni_beta BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.pubblicazioni_beta FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();

CREATE FUNCTION cda14_private.beta_documenti_authenticated(p_op text,p_args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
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
END $f$;
REVOKE ALL ON FUNCTION cda14_private.beta_documenti_authenticated(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION cda14_private.beta_documenti_authenticated(text,jsonb) TO authenticated;
CREATE FUNCTION public.cda_beta_documenti(p_op text,p_args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $f$ SELECT cda14_private.beta_documenti_authenticated(p_op,p_args); $f$;
REVOKE ALL ON FUNCTION public.cda_beta_documenti(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.cda_beta_documenti(text,jsonb) TO authenticated;

DO $t$ BEGIN
 IF has_function_privilege('anon','public.cda_beta_documenti(text,jsonb)','EXECUTE') OR has_function_privilege('service_role','public.cda_beta_documenti(text,jsonb)','EXECUTE') OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='cda14_private' AND c.relkind IN ('r','v','m','p') AND (has_table_privilege('authenticated',c.oid,'SELECT') OR has_table_privilege('authenticated',c.oid,'INSERT') OR has_table_privilege('authenticated',c.oid,'UPDATE') OR has_table_privilege('authenticated',c.oid,'DELETE'))) THEN RAISE EXCEPTION 'ACL non isolate'; END IF;
END $t$;
INSERT INTO auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role) VALUES ('f7150000-0000-4000-8000-000000000001','doc-beta-staff@example.invalid',now(),now(),now(),'authenticated','authenticated');
INSERT INTO auth.sessions(id,user_id) VALUES ('f7150000-0000-4000-8000-000000000011','f7150000-0000-4000-8000-000000000001');
INSERT INTO public.ruoli_utente(utente_id,ruolo) VALUES ('f7150000-0000-4000-8000-000000000001','segreteria');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','f7150000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"f7150000-0000-4000-8000-000000000001","session_id":"f7150000-0000-4000-8000-000000000011","role":"authenticated"}',true);
DO $t$ DECLARE v jsonb; blocked boolean:=false; BEGIN
 v:=public.cda_beta_documenti('status');
 IF v->>'renderer_configurato' IS DISTINCT FROM 'false' OR v->>'staff' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Stato errato'; END IF;
 BEGIN PERFORM public.cda_beta_documenti('prenota','{"id":"f7150000-0000-4000-8000-000000000021","seduta_id":"f7150000-0000-4000-8000-000000000022"}'); EXCEPTION WHEN raise_exception THEN IF SQLERRM='Generatore non configurato' THEN blocked:=true; ELSE RAISE; END IF; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Generazione senza chiave consentita'; END IF;
 IF jsonb_array_length(public.cda_beta_documenti('candidature')->'items')<>0 THEN RAISE EXCEPTION 'Candidature inattese'; END IF;
END $t$;
ROLLBACK;
SELECT 'CDA_BETA_DOCS_DDL_ACL_OK' test,(SELECT count(*) FROM auth.users) utenti,to_regprocedure('public.cda_beta_documenti(text,jsonb)') IS NULL ddl_rolled_back;