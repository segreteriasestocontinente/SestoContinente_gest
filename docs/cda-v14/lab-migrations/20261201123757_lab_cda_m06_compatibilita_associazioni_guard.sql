BEGIN;
-- Laboratory only. Additive guards; no backfill and no replacement of legacy functions.
CREATE FUNCTION cda14_private.verifica_provenienza_adesione() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE a public.adesioni%ROWTYPE; q public.qualifiche_associative%ROWTYPE;
BEGIN
 PERFORM public.blocco_tess_p321();
 IF TG_OP='DELETE' THEN
  IF OLD.categoria<>'da_classificare' THEN RAISE EXCEPTION 'Provenienza classificata non cancellabile' USING ERRCODE='P3901'; END IF;
  RETURN OLD;
 END IF;
 SELECT * INTO STRICT a FROM public.adesioni WHERE id=NEW.adesione_id FOR UPDATE;
 IF TG_OP='UPDATE' AND (NEW.adesione_id<>OLD.adesione_id OR (OLD.categoria<>'da_classificare' AND (NEW.categoria,NEW.richiesta_id,NEW.evidenza_ref,NEW.presentata_il) IS DISTINCT FROM (OLD.categoria,OLD.richiesta_id,OLD.evidenza_ref,OLD.presentata_il)) OR (OLD.qualifica_id IS NOT NULL AND NEW.qualifica_id IS DISTINCT FROM OLD.qualifica_id)) THEN
  RAISE EXCEPTION 'Provenienza o qualifica già classificata: rettifica separata' USING ERRCODE='P3901';
 END IF;
 IF NEW.richiesta_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.richieste r WHERE r.id=NEW.richiesta_id AND r.persona_id=a.persona_id) THEN RAISE EXCEPTION 'Richiesta di altra persona' USING ERRCODE='P3901'; END IF;
 IF NEW.categoria IN ('nuova_online','nuova_manualizzata') AND EXISTS(SELECT 1 FROM public.cda_adesioni WHERE adesione_id=a.id) THEN RAISE EXCEPTION 'Pratica già assegnata a verbale legacy' USING ERRCODE='P3901'; END IF;
 IF NEW.categoria IN ('nuova_online','nuova_manualizzata') AND (a.stato<>'da_perfezionare' OR a.verbale_cda_id IS NOT NULL) THEN RAISE EXCEPTION 'Nuova ammissione non classificabile' USING ERRCODE='P3901'; END IF;
 IF NEW.qualifica_id IS NOT NULL THEN
  SELECT * INTO STRICT q FROM public.qualifiche_associative WHERE id=NEW.qualifica_id;
  IF q.persona_id<>a.persona_id THEN RAISE EXCEPTION 'Qualifica di altra persona' USING ERRCODE='P3901'; END IF;
  IF NEW.categoria IN ('nuova_online','nuova_manualizzata') AND (q.origine<>'delibera' OR NOT EXISTS(SELECT 1 FROM public.eventi_qualifica_associativa e WHERE e.qualifica_id=q.id AND e.tipo='ammissione' AND e.data_evento=q.ammessa_il)) THEN RAISE EXCEPTION 'Qualifica non derivante dal motore deliberativo' USING ERRCODE='P3901'; END IF;
 END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER cda14_provenienza_guard BEFORE INSERT OR UPDATE OR DELETE ON public.provenienza_adesioni FOR EACH ROW EXECUTE FUNCTION cda14_private.verifica_provenienza_adesione();

-- Existing legacy statement-level lock runs before this row trigger.
-- Private definer is used only for the trigger to read protected tables, not as an API.
CREATE FUNCTION cda14_private.proteggi_attivazione_annuale() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE pr public.provenienza_adesioni%ROWTYPE; q public.qualifiche_associative%ROWTYPE; oggi date:=(now() AT TIME ZONE 'Europe/Rome')::date;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.stato='attiva' THEN RAISE EXCEPTION 'Creare prima la posizione da perfezionare e classificarla' USING ERRCODE='P3902'; END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO pr FROM public.provenienza_adesioni WHERE adesione_id=OLD.id;
 IF (NEW.persona_id,NEW.stagione_id) IS DISTINCT FROM (OLD.persona_id,OLD.stagione_id) AND (pr.adesione_id IS NOT NULL OR OLD.stato IN ('attiva','sospesa') OR NEW.stato='attiva') THEN
  RAISE EXCEPTION 'Identità della posizione associativa protetta' USING ERRCODE='P3902';
 END IF;
 IF NEW.stato<>'attiva' OR (OLD.stato='attiva' AND NEW.verbale_cda_id IS NOT DISTINCT FROM OLD.verbale_cda_id) THEN RETURN NEW; END IF;
 IF pr.adesione_id IS NULL OR pr.categoria IN ('da_classificare','collaudo') OR pr.qualifica_id IS NULL THEN RAISE EXCEPTION 'Attivazione sospesa: qualifica associativa da verificare' USING ERRCODE='P3902'; END IF;
 SELECT * INTO q FROM public.qualifiche_associative WHERE id=pr.qualifica_id;
 IF q.id IS NULL OR q.persona_id<>NEW.persona_id OR q.cessata_il IS NOT NULL OR (q.ammessa_il IS NULL AND q.origine<>'storica_documentata') OR q.ammessa_il>oggi THEN RAISE EXCEPTION 'Qualifica associativa non corrente' USING ERRCODE='P3902'; END IF;
 IF pr.categoria IN ('nuova_online','nuova_manualizzata') THEN
  IF NEW.verbale_cda_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM public.cda_esiti_domande e JOIN public.cda_deliberazioni d ON d.id=e.delibera_id WHERE e.adesione_id=OLD.id AND e.persona_id=NEW.persona_id AND e.qualifica_id=q.id AND e.esito='ammessa' AND d.data_delibera=q.ammessa_il AND e.richiesta_id IS NOT DISTINCT FROM pr.richiesta_id) THEN RAISE EXCEPTION 'Ammissione CDA v1.4 non verificata' USING ERRCODE='P3902'; END IF;
 END IF;
 -- Legacy trigger still independently checks staff / approved legacy minutes.
 RETURN NEW;
END $f$;
CREATE TRIGGER cda14_attivazione_guard BEFORE INSERT OR UPDATE ON public.adesioni FOR EACH ROW EXECUTE FUNCTION cda14_private.proteggi_attivazione_annuale();

CREATE FUNCTION cda14_private.proteggi_collegamento_legacy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 PERFORM public.blocco_tess_p321();
 IF EXISTS(SELECT 1 FROM public.provenienza_adesioni p WHERE p.adesione_id=NEW.adesione_id AND p.categoria IN ('nuova_online','nuova_manualizzata','collaudo')) THEN
  RAISE EXCEPTION 'Pratica riservata al nuovo procedimento CDA' USING ERRCODE='P3903';
 END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER cda14_collegamento_legacy_guard BEFORE INSERT OR UPDATE ON public.cda_adesioni FOR EACH ROW EXECUTE FUNCTION cda14_private.proteggi_collegamento_legacy();

CREATE VIEW cda14_private.posizioni_associative AS
 SELECT a.id AS adesione_id,a.persona_id,a.stagione_id,a.stato AS stato_annuale,pr.categoria,pr.qualifica_id,q.ammessa_il,q.cessata_il,
 CASE WHEN q.id IS NULL THEN 'non_verificata' WHEN q.cessata_il IS NOT NULL THEN 'cessata' WHEN q.ammessa_il>(now() AT TIME ZONE 'Europe/Rome')::date THEN 'futura' ELSE 'corrente' END AS stato_qualifica,
 e.esito AS ultimo_esito,d.data_delibera
 FROM public.adesioni a LEFT JOIN public.provenienza_adesioni pr ON pr.adesione_id=a.id LEFT JOIN public.qualifiche_associative q ON q.id=pr.qualifica_id AND q.persona_id=a.persona_id
 LEFT JOIN LATERAL (SELECT x.* FROM public.cda_esiti_domande x JOIN public.cda_deliberazioni y ON y.id=x.delibera_id WHERE x.adesione_id=a.id ORDER BY y.data_delibera DESC,y.registrata_il DESC,x.id DESC LIMIT 1) e ON true
 LEFT JOIN public.cda_deliberazioni d ON d.id=e.delibera_id;
ALTER VIEW cda14_private.posizioni_associative SET (security_invoker=true);
REVOKE ALL ON cda14_private.posizioni_associative FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION cda14_private.verifica_provenienza_adesione(),cda14_private.proteggi_attivazione_annuale(),cda14_private.proteggi_collegamento_legacy() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;