BEGIN;
DO $guard$ BEGIN IF (SELECT count(*) FROM supabase_migrations.schema_migrations)<>54 OR EXISTS(SELECT 1 FROM auth.users) OR EXISTS(SELECT 1 FROM public.persone) OR EXISTS(SELECT 1 FROM public.cda_deliberazioni) THEN RAISE EXCEPTION 'LAB non esclusivo'; END IF; END $guard$;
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

DO $acl$ BEGIN
 IF has_function_privilege('anon','public.cda_beta(text,jsonb)','EXECUTE') OR has_function_privilege('service_role','public.cda_beta(text,jsonb)','EXECUTE') OR has_function_privilege('authenticated','cda14_private.gateway_h4(uuid,uuid,text,jsonb)','EXECUTE') OR has_function_privilege('authenticated','cda14_private.beta_operativa(text,jsonb)','EXECUTE') OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='cda14_private' AND c.relkind IN ('r','v','m','p') AND (has_table_privilege('authenticated',c.oid,'SELECT') OR has_table_privilege('authenticated',c.oid,'INSERT') OR has_table_privilege('authenticated',c.oid,'UPDATE') OR has_table_privilege('authenticated',c.oid,'DELETE'))) THEN RAISE EXCEPTION 'ACL non isolate'; END IF;
END $acl$;
INSERT INTO auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role) VALUES ('f7140000-0000-4000-8000-000000000001','cda-beta-staff@example.invalid',now(),now(),now(),'authenticated','authenticated'),('f7140000-0000-4000-8000-000000000002','cda-beta-member@example.invalid',now(),now(),now(),'authenticated','authenticated');
INSERT INTO auth.sessions(id,user_id) VALUES ('f7140000-0000-4000-8000-000000000011','f7140000-0000-4000-8000-000000000001'),('f7140000-0000-4000-8000-000000000012','f7140000-0000-4000-8000-000000000002');
INSERT INTO public.ruoli_utente(utente_id,ruolo) VALUES ('f7140000-0000-4000-8000-000000000001','segreteria');
INSERT INTO public.persone(id,nome,cognome) VALUES ('f7140000-0000-4000-8000-000000000021','Test','Beta');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','f7140000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"f7140000-0000-4000-8000-000000000001","session_id":"f7140000-0000-4000-8000-000000000011","role":"authenticated"}',true);
DO $staff$ DECLARE v jsonb; mid uuid; sid uuid; BEGIN
 v:=public.cda_beta('scope'); IF v->>'staff' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Staff non riconosciuto'; END IF;
 v:=public.cda_beta('persone'); IF jsonb_array_length(v->'items')<>1 THEN RAISE EXCEPTION 'Lista errata'; END IF;
 mid:=(public.cda_beta('crea_mandato','{"persona_id":"f7140000-0000-4000-8000-000000000021","dal":"2026-01-01","al":"2029-12-31","atto_ref":"TEST-LAB"}')->>'id')::uuid;
 IF mid IS NULL THEN RAISE EXCEPTION 'Mandato non creato'; END IF;
 sid:=(public.cda_beta('crea_seduta','{"data_seduta":"2026-11-30","modalita":"presenza","luogo":"LAB","eletti":3,"verifica_ref":"TEST-LAB"}')->>'id')::uuid;
 IF sid IS NULL OR public.cda_beta('seduta_dettaglio',jsonb_build_object('id',sid))->'seduta'->>'stato' IS DISTINCT FROM 'preparazione' THEN RAISE EXCEPTION 'Seduta non creata'; END IF;
END $staff$;
SELECT set_config('request.jwt.claim.sub','f7140000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"f7140000-0000-4000-8000-000000000002","session_id":"f7140000-0000-4000-8000-000000000012","role":"authenticated"}',true);
DO $member$ DECLARE denied boolean:=false; BEGIN
 IF public.cda_beta('scope')->>'staff' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Privilegio errato'; END IF;
 BEGIN PERFORM public.cda_beta('persone'); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Lista esposta'; END IF;
END $member$;
SELECT set_config('request.jwt.claims','{"sub":"f7140000-0000-4000-8000-000000000002","session_id":"f7140000-0000-4000-8000-000000000011","role":"authenticated"}',true);
DO $invalid$ DECLARE denied boolean:=false; BEGIN
 BEGIN PERFORM public.cda_beta('scope'); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Sessione di altro utente accettata'; END IF;
END $invalid$;
ROLLBACK;
SELECT 'CDA_BETA_AUTH_OPERATIVA_MINIMA_OK' test,(SELECT count(*) FROM auth.users) utenti,(SELECT count(*) FROM public.persone) persone,(SELECT count(*) FROM public.cda_sedute) sedute,to_regprocedure('public.cda_beta(text,jsonb)') IS NULL ddl_rolled_back;