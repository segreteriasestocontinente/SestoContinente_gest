BEGIN;
CREATE ROLE cda_h4_gateway NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
CREATE FUNCTION cda14_private.gateway_h4(p_actor uuid,p_session uuid,p_op text,p_args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE staff boolean; board boolean; pgno integer; skiprows integer; lim integer:=25; rows jsonb; n integer; a integer; j jsonb;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR NOT EXISTS(
  SELECT 1 FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
  WHERE s.id=p_session AND s.user_id=p_actor AND (s.not_after IS NULL OR s.not_after>now()) AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
  AND NOT EXISTS(SELECT 1 FROM public.eliminazioni_account_pendenti e WHERE e.utente_id=p_actor)
 ) THEN RAISE EXCEPTION 'Sessione LAB non valida' USING ERRCODE='42501'; END IF;
 PERFORM set_config('request.jwt.claim.sub',p_actor::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'session_id',p_session,'role','authenticated')::text,true);
 IF NOT public.account_corrente_abilitato() THEN RAISE EXCEPTION 'Account non abilitato' USING ERRCODE='42501'; END IF;
 staff:=public.is_staff();
 board:=staff OR EXISTS(SELECT 1 FROM public.ruoli_utente r JOIN public.collegamenti_persone c ON c.utente_id=r.utente_id AND c.relazione='titolare' JOIN public.cda_mandati m ON m.persona_id=c.persona_id
 WHERE r.utente_id=p_actor AND r.ruolo='consigliere_cda' AND m.dal<=(now() AT TIME ZONE 'Europe/Rome')::date AND m.al>=(now() AT TIME ZONE 'Europe/Rome')::date AND m.cessato_il IS NULL);
 IF jsonb_typeof(p_args) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Argomenti non validi'; END IF;
 pgno:=coalesce((p_args->>'page')::integer,1);
 IF pgno NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Pagina non valida'; END IF;
 skiprows:=(pgno-1)*lim;
 CASE p_op
 WHEN 'scope' THEN
  RETURN jsonb_build_object('staff',staff,'board',board,'associato',cda14_private.titolo_consultazione_cda(),'conferma_ufficiale',false,'pubblicazione',false);
 WHEN 'conferme' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT p.versione_id,v.versione,s.data_seduta,p.conferme_richieste,p.mfa_aggiuntiva,cda14_private.candidato_conferma_singola(p.versione_id,p.pdf_sha256) candidato,p.stato
   FROM cda14_private.piani_conferma_singola p JOIN cda14_private.documenti_versioni v ON v.id=p.versione_id JOIN public.cda_sedute s ON s.id=v.seduta_id
   WHERE (staff OR cda14_private.candidato_conferma_singola(p.versione_id,p.pdf_sha256)) AND NOT EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione)
   ORDER BY s.data_seduta DESC,p.versione_id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'rigetti' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT e.id esito_id,d.data_delibera,e.motivazione,r.id ricorso_id,r.decisione,EXISTS(SELECT 1 FROM cda14_private.avvisi_rigetto a WHERE a.esito_id=e.id AND a.destinatario=p_actor) avviso_predisposto
   FROM public.cda_esiti_domande e JOIN public.cda_deliberazioni d ON d.id=e.delibera_id LEFT JOIN cda14_private.ricorsi_ammissione r ON r.esito_id=e.id
   WHERE e.esito='respinta' AND cda14_private.rappresenta_persona(e.persona_id) ORDER BY d.data_delibera DESC,e.id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'morosita' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT a.quota_id,p.nome,p.cognome,a.scadenza,a.residuo,a.rilevato_il
   FROM cda14_private.avvisi_morosita_correnti a JOIN public.qualifiche_associative q ON q.id=a.qualifica_id JOIN public.persone p ON p.id=q.persona_id
   WHERE a.destinatario=p_actor AND board ORDER BY a.scadenza,a.quota_id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'mandati' THEN
  IF NOT board THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT m.id,p.nome,p.cognome,m.dal,m.al,m.cessato_il,m.atto_nomina_ref,
    EXISTS(SELECT 1 FROM cda14_private.avvisi_mandati a WHERE a.mandato_id=m.id) avviso_scadenza,
    EXISTS(SELECT 1 FROM cda14_private.avvisi_assenze a WHERE a.mandato_id=m.id) avviso_assenze
   FROM public.cda_mandati m JOIN public.persone p ON p.id=m.persona_id ORDER BY m.dal DESC,m.id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'ricorsi_staff' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT r.id,r.esito_id,p.nome,p.cognome,r.canale,r.testo,r.presentato_il,r.decisione,r.data_assemblea,r.atto_assemblea_ref
   FROM cda14_private.ricorsi_ammissione r JOIN public.cda_esiti_domande e ON e.id=r.esito_id JOIN public.persone p ON p.id=e.persona_id
   ORDER BY r.presentato_il DESC,r.id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'rigetti_staff' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT e.id esito_id,p.nome,p.cognome,d.data_delibera
   FROM public.cda_esiti_domande e JOIN public.persone p ON p.id=e.persona_id JOIN public.cda_deliberazioni d ON d.id=e.delibera_id
   WHERE e.esito='respinta' AND NOT EXISTS(SELECT 1 FROM cda14_private.ricorsi_ammissione r WHERE r.esito_id=e.id)
   ORDER BY d.data_delibera DESC,e.id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'sedute' THEN
  IF NOT board THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT s.id,s.data_seduta,s.stato,s.numero_progressivo,s.anno,
   (SELECT count(*) FROM public.cda_mandati m WHERE s.data_seduta BETWEEN m.dal AND m.al AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta)) in_carica,
   (SELECT count(*) FROM public.cda_presenze p WHERE p.seduta_id=s.id AND p.presenza='presente' AND p.diritto_voto) presenti,
   a.ordinaria_autorizzata
   FROM public.cda_sedute s LEFT JOIN public.cda_assetti_seduta a ON a.seduta_id=s.id ORDER BY s.data_seduta DESC,s.id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'prepara_avvisi' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  n:=cda14_private.prepara_avvisi_morosita(); a:=cda14_private.prepara_avvisi_rigetto();
  RETURN jsonb_build_object('morosita',n,'rigetti',a,'consegna_esterna',false);
 WHEN 'ricorso_online' THEN
  RETURN jsonb_build_object('id',cda14_private.registra_ricorso((p_args->>'esito_id')::uuid,'online',p_args->>'testo'));
 WHEN 'ricorso_scritto' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('id',cda14_private.registra_ricorso((p_args->>'esito_id')::uuid,'scritto',p_args->>'testo',p_args->>'documento_ref'));
 WHEN 'esito_ricorso' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  PERFORM cda14_private.registra_esito_ricorso((p_args->>'id')::uuid,p_args->>'decisione',(p_args->>'data_assemblea')::date,p_args->>'atto_ref');
  RETURN jsonb_build_object('registrato',true,'ammissione_automatica',false);
 ELSE RAISE EXCEPTION 'Operazione non autorizzata' USING ERRCODE='42501';
 END CASE;
 RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(value ORDER BY ord) FROM jsonb_array_elements(rows) WITH ORDINALITY t(value,ord) WHERE ord<=lim),'[]'),'more',jsonb_array_length(rows)>lim,'page',pgno);
END $f$;
REVOKE ALL ON FUNCTION cda14_private.gateway_h4(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA cda14_private TO cda_h4_gateway;
GRANT EXECUTE ON FUNCTION cda14_private.gateway_h4(uuid,uuid,text,jsonb) TO cda_h4_gateway;
COMMIT;