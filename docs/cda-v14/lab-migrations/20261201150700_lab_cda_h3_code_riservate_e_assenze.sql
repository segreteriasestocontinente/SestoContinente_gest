BEGIN;
CREATE TABLE cda14_private.avvisi_rigetto(
 esito_id uuid NOT NULL REFERENCES public.cda_esiti_domande(id),
 destinatario uuid NOT NULL REFERENCES auth.users(id),
 predisposto_il timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(esito_id,destinatario)
);
ALTER TABLE cda14_private.avvisi_rigetto ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER cda14_arresto_h3 BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.avvisi_rigetto FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE FUNCTION cda14_private.prepara_avvisi_rigetto() RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE n integer;
BEGIN
 PERFORM public.blocco_tess_p321();
 INSERT INTO cda14_private.avvisi_rigetto(esito_id,destinatario)
 SELECT DISTINCT e.esito_id,u.id FROM cda14_private.rigetti_da_comunicare e
 JOIN public.persone p ON p.id=e.persona_id
 JOIN public.collegamenti_persone c ON c.persona_id=p.id
 JOIN auth.users u ON u.id=c.utente_id
 WHERE u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND (c.relazione='titolare' OR (c.relazione='tutore' AND p.data_nascita>((now() AT TIME ZONE 'Europe/Rome')::date-interval '18 years')::date AND p.data_nascita<=(now() AT TIME ZONE 'Europe/Rome')::date AND EXISTS(
 SELECT 1 FROM public.relazioni_tutori rt JOIN public.collegamenti_persone g ON g.persona_id=rt.tutore_id AND g.utente_id=u.id AND g.relazione='titolare' WHERE rt.minore_id=p.id)))
 ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $f$;
CREATE VIEW cda14_private.avvisi_morosita_correnti WITH (security_invoker=true) AS
 SELECT a.quota_id,a.scadenza,a.qualifica_id,a.destinatario,m.residuo,a.rilevato_il
 FROM cda14_private.avvisi_morosita a JOIN cda14_private.morosita_da_segnalare m ON (m.quota_id,m.scadenza,m.qualifica_id)=(a.quota_id,a.scadenza,a.qualifica_id)
 JOIN auth.users u ON u.id=a.destinatario
 WHERE u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND EXISTS(SELECT 1 FROM public.ruoli_utente r WHERE r.utente_id=u.id AND (r.ruolo IN ('amministratore','segreteria') OR (r.ruolo='consigliere_cda' AND EXISTS(
 SELECT 1 FROM public.collegamenti_persone cp JOIN public.cda_mandati md ON md.persona_id=cp.persona_id WHERE cp.utente_id=u.id AND cp.relazione='titolare' AND md.dal<=(now() AT TIME ZONE 'Europe/Rome')::date AND md.al>=(now() AT TIME ZONE 'Europe/Rome')::date AND md.cessato_il IS NULL))));
-- Compare all completed sessions in the mandate, not just those with a recorded presence.
CREATE OR REPLACE VIEW cda14_private.avvisi_assenze WITH (security_invoker=true) AS
 WITH ultime AS (
 SELECT m.id mandato_id,m.persona_id,p.presenza,row_number() OVER(PARTITION BY m.id ORDER BY s.data_seduta DESC,s.id DESC) rn
 FROM public.cda_mandati m JOIN public.cda_sedute s ON s.stato='conclusa' AND s.data_seduta BETWEEN m.dal AND m.al AND s.data_seduta<=(now() AT TIME ZONE 'Europe/Rome')::date AND (m.cessato_il IS NULL OR s.data_seduta<m.cessato_il)
 LEFT JOIN public.cda_presenze p ON p.seduta_id=s.id AND p.mandato_id=m.id AND p.persona_id=m.persona_id
 WHERE m.cessato_il IS NULL AND m.dal<=(now() AT TIME ZONE 'Europe/Rome')::date AND m.al>=(now() AT TIME ZONE 'Europe/Rome')::date
 ) SELECT mandato_id,persona_id FROM ultime WHERE rn<=3 GROUP BY mandato_id,persona_id HAVING count(*)=3 AND count(*) FILTER(WHERE presenza='assente')=3;
REVOKE ALL ON cda14_private.avvisi_rigetto,cda14_private.avvisi_morosita_correnti FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION cda14_private.prepara_avvisi_rigetto() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;