BEGIN;
CREATE TABLE cda14_private.eventi_mandati_beta(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),mandato_id uuid NOT NULL REFERENCES public.cda_mandati(id),attore uuid NOT NULL,data_evento date NOT NULL,atto_ref text NOT NULL,motivo text NOT NULL,registrato_il timestamptz NOT NULL DEFAULT now());
CREATE TABLE cda14_private.eventi_sedute_beta(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),seduta_id uuid NOT NULL REFERENCES public.cda_sedute(id),tipo text NOT NULL CHECK(tipo IN ('convocazione','annullamento')),attore uuid NOT NULL,evidenza_ref text NOT NULL,registrato_il timestamptz NOT NULL DEFAULT now());
ALTER TABLE cda14_private.eventi_mandati_beta ENABLE ROW LEVEL SECURITY;
ALTER TABLE cda14_private.eventi_sedute_beta ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cda14_private.eventi_mandati_beta,cda14_private.eventi_sedute_beta FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION cda14_private.genera_avvisi_beta() RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE n1 integer;n2 integer;n3 integer;n4 integer;
BEGIN
 PERFORM public.blocco_tess_p321();
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 IF (SELECT nuove_scritture FROM cda14_private.stato_operativo_lab WHERE id=true) IS DISTINCT FROM true THEN RETURN jsonb_build_object('sospesa',true,'notifiche',0); END IF;
 PERFORM cda14_private.prepara_avvisi_morosita();
 PERFORM cda14_private.prepara_avvisi_rigetto();
 INSERT INTO public.notifiche(utente_id,tipo,riferimento,titolo,messaggio)
 SELECT DISTINCT a.destinatario,'cda_rigetto',a.esito_id::text,'Aggiornamento domanda di ammissione','Consulta l’esito riservato in Area personale > Verbali e domande > Le mie domande.'
 FROM cda14_private.avvisi_rigetto a JOIN public.cda_esiti_domande e ON e.id=a.esito_id JOIN public.persone p ON p.id=e.persona_id JOIN public.collegamenti_persone c ON c.persona_id=p.id AND c.utente_id=a.destinatario JOIN auth.users u ON u.id=a.destinatario
 WHERE u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now()) AND NOT EXISTS(SELECT 1 FROM public.eliminazioni_account_pendenti x WHERE x.utente_id=u.id)
 AND (c.relazione='titolare' OR (c.relazione='tutore' AND p.data_nascita>((now() AT TIME ZONE 'Europe/Rome')::date-interval '18 years')::date AND p.data_nascita<=(now() AT TIME ZONE 'Europe/Rome')::date AND EXISTS(SELECT 1 FROM public.relazioni_tutori rt JOIN public.collegamenti_persone g ON g.persona_id=rt.tutore_id AND g.utente_id=u.id AND g.relazione='titolare' WHERE rt.minore_id=p.id)))
 ON CONFLICT(utente_id,tipo,riferimento) DO NOTHING;
 GET DIAGNOSTICS n1=ROW_COUNT;
 INSERT INTO public.notifiche(utente_id,tipo,riferimento,titolo,messaggio)
 SELECT a.destinatario,'cda_morosita',a.quota_id::text||':'||a.scadenza::text,'Verifica amministrativa CdA','Consulta gli avvisi riservati in Organi sociali > CdA v1.4. Nessuna decadenza automatica.'
 FROM cda14_private.avvisi_morosita_correnti a WHERE NOT EXISTS(SELECT 1 FROM public.eliminazioni_account_pendenti x WHERE x.utente_id=a.destinatario)
 ON CONFLICT(utente_id,tipo,riferimento) DO NOTHING;
 GET DIAGNOSTICS n2=ROW_COUNT;
 INSERT INTO public.notifiche(utente_id,tipo,riferimento,titolo,messaggio)
 SELECT DISTINCT u.id,'cda_mandato',m.mandato_id::text||':'||m.tipo,'Verifica mandato CdA','Consulta la sezione Mandati e cariche del CdA. Nessuna sostituzione automatica.'
 FROM cda14_private.avvisi_mandati m CROSS JOIN auth.users u
 WHERE u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now()) AND NOT EXISTS(SELECT 1 FROM public.eliminazioni_account_pendenti x WHERE x.utente_id=u.id)
 AND EXISTS(SELECT 1 FROM public.ruoli_utente r WHERE r.utente_id=u.id AND (r.ruolo IN ('amministratore','segreteria') OR (r.ruolo='consigliere_cda' AND EXISTS(SELECT 1 FROM public.collegamenti_persone cp JOIN public.cda_mandati md ON md.persona_id=cp.persona_id WHERE cp.utente_id=u.id AND cp.relazione='titolare' AND md.dal<=(now() AT TIME ZONE 'Europe/Rome')::date AND md.al>=(now() AT TIME ZONE 'Europe/Rome')::date AND md.cessato_il IS NULL))))
 ON CONFLICT(utente_id,tipo,riferimento) DO NOTHING;
 GET DIAGNOSTICS n3=ROW_COUNT;
 INSERT INTO public.notifiche(utente_id,tipo,riferimento,titolo,messaggio)
 SELECT DISTINCT u.id,'cda_assenze',m.mandato_id::text,'Verifica assenze CdA','Verifica le assenze consecutive nella sezione Mandati e cariche. Nessuna cessazione automatica.'
 FROM cda14_private.avvisi_assenze m CROSS JOIN auth.users u
 WHERE u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now()) AND NOT EXISTS(SELECT 1 FROM public.eliminazioni_account_pendenti x WHERE x.utente_id=u.id)
 AND EXISTS(SELECT 1 FROM public.ruoli_utente r WHERE r.utente_id=u.id AND (r.ruolo IN ('amministratore','segreteria') OR (r.ruolo='consigliere_cda' AND EXISTS(SELECT 1 FROM public.collegamenti_persone cp JOIN public.cda_mandati md ON md.persona_id=cp.persona_id WHERE cp.utente_id=u.id AND cp.relazione='titolare' AND md.dal<=(now() AT TIME ZONE 'Europe/Rome')::date AND md.al>=(now() AT TIME ZONE 'Europe/Rome')::date AND md.cessato_il IS NULL))))
 ON CONFLICT(utente_id,tipo,riferimento) DO NOTHING;
 GET DIAGNOSTICS n4=ROW_COUNT;
 RETURN jsonb_build_object('notifiche',n1+n2+n3+n4,'rigetti',n1,'morosita',n2,'mandati',n3,'assenze',n4,'consegna_esterna',false);
END $f$;
REVOKE ALL ON FUNCTION cda14_private.genera_avvisi_beta() FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.genera_avvisi_cda_beta() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $f$ SELECT cda14_private.genera_avvisi_beta(); $f$;
REVOKE ALL ON FUNCTION public.genera_avvisi_cda_beta() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.genera_avvisi_cda_beta() TO service_role;
CREATE OR REPLACE FUNCTION cda14_private.beta_operativa(p_op text,p_args jsonb)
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
 IF p_op NOT IN ('persone','pratiche','libro','cariche','seduta_dettaglio','fonte','crea_mandato','cessa_mandato','crea_carica','documenta_qualifica','cessa_qualifica','classifica','crea_seduta','convoca_seduta','annulla_seduta','salva_presenze','apri_seduta','delibera','chiudi_seduta') THEN RAISE EXCEPTION 'Operazione non autorizzata' USING ERRCODE='42501'; END IF;
 v_scope:=cda14_private.gateway_h4(v_actor,v_session,'scope','{}'::jsonb);
 IF v_scope->>'staff' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 RETURN cda14_private.beta_operativa(p_op,p_args);
END $f$;

COMMIT;
