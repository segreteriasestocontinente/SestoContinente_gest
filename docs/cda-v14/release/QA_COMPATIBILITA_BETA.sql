BEGIN;
DO $g$ BEGIN IF (SELECT count(*) FROM supabase_migrations.schema_migrations)<>54 OR EXISTS(SELECT 1 FROM auth.users) OR EXISTS(SELECT 1 FROM public.persone) OR EXISTS(SELECT 1 FROM public.adesioni) THEN RAISE EXCEPTION 'LAB non esclusivo'; END IF; END $g$;
CREATE OR REPLACE FUNCTION cda14_private.proteggi_attivazione_annuale()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE pr public.provenienza_adesioni%ROWTYPE; q public.qualifiche_associative%ROWTYPE; oggi date:=(now() AT TIME ZONE 'Europe/Rome')::date;
BEGIN
 IF TG_OP='INSERT' THEN RETURN NEW; END IF;
 SELECT * INTO pr FROM public.provenienza_adesioni WHERE adesione_id=OLD.id;
 IF pr.adesione_id IS NULL THEN RETURN NEW; END IF; -- transitional legacy path, no fabricated classification
 IF (NEW.id,NEW.persona_id,NEW.stagione_id) IS DISTINCT FROM (OLD.id,OLD.persona_id,OLD.stagione_id) AND (pr.adesione_id IS NOT NULL OR OLD.stato IN ('attiva','sospesa') OR NEW.stato='attiva') THEN
  RAISE EXCEPTION 'Identità della posizione associativa protetta' USING ERRCODE='P3902';
 END IF;
 IF pr.categoria IN ('nuova_online','nuova_manualizzata','collaudo') AND NEW.verbale_cda_id IS NOT NULL THEN RAISE EXCEPTION 'Collegamento legacy non consentito per questa pratica' USING ERRCODE='P3902'; END IF;
 IF NEW.stato<>'attiva' OR (OLD.stato='attiva' AND NEW.verbale_cda_id IS NOT DISTINCT FROM OLD.verbale_cda_id) THEN RETURN NEW; END IF;
 IF pr.adesione_id IS NULL OR pr.categoria IN ('da_classificare','collaudo') OR pr.qualifica_id IS NULL THEN RAISE EXCEPTION 'Attivazione sospesa: qualifica associativa da verificare' USING ERRCODE='P3902'; END IF;
 SELECT * INTO q FROM public.qualifiche_associative WHERE id=pr.qualifica_id;
 IF q.id IS NULL OR q.persona_id<>NEW.persona_id OR q.cessata_il IS NOT NULL OR (q.ammessa_il IS NULL AND q.origine<>'storica_documentata') OR q.ammessa_il>oggi THEN RAISE EXCEPTION 'Qualifica associativa non corrente' USING ERRCODE='P3902'; END IF;
 IF q.origine='appello' THEN RAISE EXCEPTION 'Effetti degli appelli non autorizzati' USING ERRCODE='P3902'; END IF;
 IF q.origine='delibera' AND NOT EXISTS(SELECT 1 FROM public.cda_esiti_domande e JOIN public.cda_deliberazioni d ON d.id=e.delibera_id WHERE e.qualifica_id=q.id AND e.persona_id=q.persona_id AND e.esito='ammessa' AND d.data_delibera=q.ammessa_il) THEN RAISE EXCEPTION 'Qualifica deliberativa priva di esito verificabile' USING ERRCODE='P3902'; END IF;
 IF pr.categoria IN ('nuova_online','nuova_manualizzata') THEN
  IF NEW.verbale_cda_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM public.cda_esiti_domande e JOIN public.cda_deliberazioni d ON d.id=e.delibera_id WHERE e.adesione_id=OLD.id AND e.persona_id=NEW.persona_id AND e.qualifica_id=q.id AND e.esito='ammessa' AND d.data_delibera=q.ammessa_il AND e.richiesta_id IS NOT DISTINCT FROM pr.richiesta_id) THEN RAISE EXCEPTION 'Ammissione CDA v1.4 non verificata' USING ERRCODE='P3902'; END IF;
 END IF;
 -- Legacy trigger still independently checks staff / approved legacy minutes.
 RETURN NEW;
END $function$
;
CREATE OR REPLACE FUNCTION cda14_private.verifica_pendente_legacy(p_verbale uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
BEGIN
 IF EXISTS(
 SELECT 1 FROM public.cda_adesioni l JOIN public.adesioni a ON a.id=l.adesione_id
 JOIN public.provenienza_adesioni pr ON pr.adesione_id=a.id
 LEFT JOIN public.qualifiche_associative q ON q.id=pr.qualifica_id
 WHERE l.verbale_id=p_verbale AND (
 a.stato<>'da_perfezionare' OR (a.verbale_cda_id IS NOT NULL AND a.verbale_cda_id<>p_verbale)
 OR pr.categoria IS NULL OR pr.categoria NOT IN ('storica','rinnovo')
 OR q.id IS NULL OR q.persona_id<>a.persona_id OR q.cessata_il IS NOT NULL
 OR q.ammessa_il>(now() AT TIME ZONE 'Europe/Rome')::date
 OR q.origine='appello'
 OR (q.origine='delibera' AND NOT EXISTS(SELECT 1 FROM public.cda_esiti_domande e JOIN public.cda_deliberazioni d ON d.id=e.delibera_id WHERE e.qualifica_id=q.id AND e.persona_id=q.persona_id AND e.esito='ammessa' AND d.data_delibera=q.ammessa_il))
 )) THEN
 RAISE EXCEPTION 'Verbale legacy sospeso: riconciliare le qualifiche documentate prima della finalizzazione' USING ERRCODE='P3904';
 END IF;
END $f$;

DO $t$ BEGIN
 IF position('IF pr.adesione_id IS NULL THEN RETURN NEW;' in pg_get_functiondef('cda14_private.proteggi_attivazione_annuale()'::regprocedure))=0 OR position('JOIN public.provenienza_adesioni pr ON pr.adesione_id=a.id' in pg_get_functiondef('cda14_private.verifica_pendente_legacy(uuid)'::regprocedure))=0 THEN RAISE EXCEPTION 'Guardie incompatibili'; END IF;
END $t$;
ROLLBACK;
SELECT 'CDA_BETA_GUARDIE_DDL_OK' AS test,(SELECT count(*) FROM public.persone) AS persone,(SELECT count(*) FROM public.adesioni) AS adesioni;