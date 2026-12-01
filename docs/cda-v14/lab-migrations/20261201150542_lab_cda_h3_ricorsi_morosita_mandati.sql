BEGIN;
CREATE TABLE cda14_private.ricorsi_ammissione(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), esito_id uuid NOT NULL UNIQUE REFERENCES public.cda_esiti_domande(id),
 presentato_da uuid NOT NULL REFERENCES auth.users(id), canale text NOT NULL CHECK(canale IN ('online','scritto')),
 testo text NOT NULL CHECK(length(btrim(testo)) BETWEEN 1 AND 10000), documento_ref text,
 presentato_il timestamptz NOT NULL DEFAULT now(), decisione text CHECK(decisione IN ('accolto','respinto')),
 atto_assemblea_ref text, data_assemblea date, registrato_da uuid REFERENCES auth.users(id),
 CHECK((decisione IS NULL AND atto_assemblea_ref IS NULL AND data_assemblea IS NULL AND registrato_da IS NULL) OR (decisione IS NOT NULL AND nullif(btrim(atto_assemblea_ref),'') IS NOT NULL AND data_assemblea IS NOT NULL AND registrato_da IS NOT NULL)),
 CHECK(canale<>'scritto' OR nullif(btrim(documento_ref),'') IS NOT NULL)
);
CREATE FUNCTION cda14_private.registra_ricorso(p_esito uuid,p_canale text,p_testo text,p_ref text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE e public.cda_esiti_domande%ROWTYPE; v uuid;
BEGIN
 PERFORM public.blocco_tess_p321();
 SELECT * INTO STRICT e FROM public.cda_esiti_domande WHERE id=p_esito;
 IF e.esito<>'respinta' OR NOT coalesce(public.account_corrente_abilitato(),false) OR auth.uid() IS NULL OR NOT coalesce((p_canale='online' AND cda14_private.rappresenta_persona(e.persona_id)) OR (p_canale='scritto' AND public.is_staff()),false) THEN RAISE EXCEPTION 'Ricorso non autorizzato' USING ERRCODE='42501'; END IF;
 INSERT INTO cda14_private.ricorsi_ammissione(esito_id,presentato_da,canale,testo,documento_ref) VALUES(p_esito,auth.uid(),p_canale,p_testo,p_ref) RETURNING id INTO v;
 RETURN v;
END $f$;
CREATE FUNCTION cda14_private.registra_esito_ricorso(p_id uuid,p_decisione text,p_data date,p_ref text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff() AND public.account_corrente_abilitato(),false) THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 PERFORM public.blocco_tess_p321();
 UPDATE cda14_private.ricorsi_ammissione SET decisione=p_decisione,data_assemblea=p_data,atto_assemblea_ref=p_ref,registrato_da=auth.uid() WHERE id=p_id AND decisione IS NULL AND p_decisione IN ('accolto','respinto') AND p_data BETWEEN (presentato_il AT TIME ZONE 'Europe/Rome')::date AND (now() AT TIME ZONE 'Europe/Rome')::date AND nullif(btrim(p_ref),'') IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Esito non registrabile'; END IF;
END $f$;
CREATE VIEW cda14_private.rigetti_da_comunicare WITH (security_invoker=true) AS SELECT e.id esito_id,e.persona_id,e.richiesta_id FROM public.cda_esiti_domande e WHERE e.esito='respinta' AND nullif(btrim(e.motivazione),'') IS NOT NULL;
CREATE FUNCTION cda14_private.leggi_rigetto(p_id uuid) RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 SELECT e.motivazione FROM public.cda_esiti_domande e WHERE e.id=p_id AND e.esito='respinta' AND cda14_private.rappresenta_persona(e.persona_id)
$f$;
CREATE VIEW cda14_private.morosita_da_segnalare WITH (security_invoker=true) AS
 SELECT s.id quota_id,s.persona_id,s.scadenza,s.residuo,q.id qualifica_id FROM public.saldi_quote s JOIN public.qualifiche_associative q ON q.persona_id=s.persona_id
 WHERE s.residuo>0 AND s.scadenza IS NOT NULL AND (now() AT TIME ZONE 'Europe/Rome')::date>(s.scadenza+interval '2 months')::date AND q.cessata_il IS NULL AND (q.ammessa_il<=(now() AT TIME ZONE 'Europe/Rome')::date OR (q.ammessa_il IS NULL AND q.origine='storica_documentata'));
CREATE TABLE cda14_private.avvisi_morosita(
 quota_id uuid NOT NULL REFERENCES public.quote_associative(id), scadenza date NOT NULL, qualifica_id uuid NOT NULL REFERENCES public.qualifiche_associative(id),
 destinatario uuid NOT NULL REFERENCES auth.users(id), residuo numeric(12,2) NOT NULL CHECK(residuo>0), rilevato_il timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(quota_id,scadenza,destinatario)
);
CREATE FUNCTION cda14_private.prepara_avvisi_morosita() RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE n integer;
BEGIN
 PERFORM public.blocco_tess_p321();
 INSERT INTO cda14_private.avvisi_morosita(quota_id,scadenza,qualifica_id,destinatario,residuo)
 SELECT m.quota_id,m.scadenza,m.qualifica_id,u.id,m.residuo FROM cda14_private.morosita_da_segnalare m CROSS JOIN auth.users u
 WHERE u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now()) AND EXISTS(
 SELECT 1 FROM public.ruoli_utente r WHERE r.utente_id=u.id AND (
 r.ruolo IN ('amministratore','segreteria') OR
 (r.ruolo='consigliere_cda' AND EXISTS(
 SELECT 1 FROM public.collegamenti_persone cp JOIN public.cda_mandati md ON md.persona_id=cp.persona_id
 WHERE cp.utente_id=u.id AND cp.relazione='titolare' AND md.dal<=(now() AT TIME ZONE 'Europe/Rome')::date AND md.al>=(now() AT TIME ZONE 'Europe/Rome')::date AND md.cessato_il IS NULL
 ))
 )) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $f$;
CREATE VIEW cda14_private.avvisi_mandati WITH (security_invoker=true) AS SELECT id mandato_id,persona_id,al, CASE WHEN al<(now() AT TIME ZONE 'Europe/Rome')::date THEN 'scaduto' ELSE 'in_scadenza' END tipo FROM public.cda_mandati WHERE cessato_il IS NULL AND al<=(now() AT TIME ZONE 'Europe/Rome')::date+30;
CREATE VIEW cda14_private.avvisi_assenze WITH (security_invoker=true) AS
 WITH ultime AS (SELECT p.mandato_id,p.persona_id,p.presenza,row_number() OVER(PARTITION BY p.mandato_id ORDER BY s.data_seduta DESC,s.id DESC) rn FROM public.cda_presenze p JOIN public.cda_sedute s ON s.id=p.seduta_id WHERE s.stato='conclusa' AND p.mandato_id IS NOT NULL)
 SELECT mandato_id,persona_id FROM ultime WHERE rn<=3 GROUP BY mandato_id,persona_id HAVING count(*)=3 AND bool_and(presenza='assente');
ALTER TABLE cda14_private.ricorsi_ammissione ENABLE ROW LEVEL SECURITY;
ALTER TABLE cda14_private.avvisi_morosita ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER cda14_arresto_h3 BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.ricorsi_ammissione FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_h3 BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.avvisi_morosita FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
REVOKE ALL ON cda14_private.ricorsi_ammissione,cda14_private.avvisi_morosita,cda14_private.rigetti_da_comunicare,cda14_private.morosita_da_segnalare,cda14_private.avvisi_mandati,cda14_private.avvisi_assenze FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION cda14_private.registra_ricorso(uuid,text,text,text),cda14_private.registra_esito_ricorso(uuid,text,date,text),cda14_private.leggi_rigetto(uuid),cda14_private.prepara_avvisi_morosita() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;