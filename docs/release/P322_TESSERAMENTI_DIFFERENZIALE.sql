-- Sesto Continente 3.2.1 / TESS phase 1. Candidate only, no production application.
BEGIN;
-- Differential release path: after the exact hosted P321 and P322 migrations.
-- All DDL in this single transaction; no existing card row is rewritten explicitly.
SET LOCAL lock_timeout='5s';
LOCK TABLE public.tesseramenti IN ACCESS EXCLUSIVE MODE;
DO $preflight$
BEGIN
 IF to_regclass('public.enti_tesseramento_p321') IS NOT NULL OR to_regclass('public.tesseramenti_revisioni') IS NOT NULL OR to_regclass('public.tesseramenti_richieste_p321') IS NOT NULL THEN
  RAISE EXCEPTION 'TESS already present or partially applied; stop and review';
 END IF;
 IF to_regclass('public.cda_caricamenti_p322') IS NULL OR to_regprocedure('public.collega_account_uuid_p322(uuid,text,uuid,text)') IS NULL
 OR to_regprocedure('public.riprendi_certificato_p321(uuid,jsonb)') IS NULL THEN RAISE EXCEPTION 'Expected deployed P321/P322 prerequisites absent'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('public.valida_tessera_p321()') AND md5(replace(p.prosrc,chr(13),''))='f81e444af9e2fc311a0330958467ac39') THEN RAISE EXCEPTION 'Legacy card validation differs; stop and review'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.tesseramenti'::regclass AND t.tgname='valida_tessera_p321' AND t.tgenabled='O' AND NOT t.tgisinternal AND t.tgfoid=to_regprocedure('public.valida_tessera_p321()') AND replace(pg_get_triggerdef(t.oid),'public.','')='CREATE TRIGGER valida_tessera_p321 BEFORE INSERT OR UPDATE OF ente, stato, numero_tessera, emessa_il, scade_il ON tesseramenti FOR EACH ROW EXECUTE FUNCTION valida_tessera_p321()') THEN RAISE EXCEPTION 'Legacy card trigger differs; stop and review'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_index i WHERE i.indexrelid=to_regclass('public.tesseramenti_ente_normalizzato_p321') AND i.indrelid='public.tesseramenti'::regclass AND i.indisunique AND i.indisvalid AND i.indisready AND i.indpred IS NULL AND i.indnatts=2 AND pg_get_indexdef(i.indexrelid,1,false)='adesione_id' AND pg_get_indexdef(i.indexrelid,2,false)='lower(btrim(ente))') THEN RAISE EXCEPTION 'Legacy card index differs; stop and review'; END IF;
 IF EXISTS(SELECT 1 FROM public.tesseramenti WHERE btrim(regexp_replace(ente,'[[:space:]]+',' ','g'))='') OR EXISTS(SELECT 1 FROM public.tesseramenti GROUP BY adesione_id,lower(btrim(regexp_replace(ente,'[[:space:]]+',' ','g'))) HAVING count(*)>1) THEN RAISE EXCEPTION 'Ambiguous legacy cards; review without rewriting'; END IF;
END $preflight$;
-- Fail rather than silently reconcile ambiguous historical rows.
CREATE UNIQUE INDEX tesseramenti_adesione_ente_normalizzato_p321
 ON public.tesseramenti (adesione_id, lower(btrim(regexp_replace(ente, '[[:space:]]+', ' ', 'g'))));
ALTER TABLE public.tesseramenti ADD CONSTRAINT tesseramenti_ente_non_vuoto_p321 CHECK (btrim(regexp_replace(ente,'[[:space:]]+',' ','g')) <> '');
ALTER TABLE public.tesseramenti ADD COLUMN revisione bigint NOT NULL DEFAULT 1 CHECK (revisione > 0);
-- Number uniqueness across members depends on issuer policy, not assumed here.
CREATE INDEX tesseramenti_numero_ricerca_p321 ON public.tesseramenti
 (lower(regexp_replace(btrim(ente), '[[:space:]]+', ' ', 'g')), btrim(numero_tessera))
 WHERE numero_tessera IS NOT NULL;
-- Immutable snapshots. Adhesion deletion (including legitimate privacy erasure)
-- cascades to its history. Ordinary card deletion does not erase the snapshots.
CREATE TABLE public.tesseramenti_revisioni (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tessera_id uuid NOT NULL,
 adesione_id uuid NOT NULL REFERENCES public.adesioni(id) ON DELETE CASCADE,
 revisione bigint NOT NULL CHECK (revisione > 0),
 operazione text NOT NULL CHECK (operazione IN ('UPDATE','DELETE')),
 dati jsonb NOT NULL,
 registrata_il timestamptz NOT NULL DEFAULT clock_timestamp(),
 attore_id uuid,
 UNIQUE(tessera_id,revisione)
);
ALTER TABLE public.tesseramenti_revisioni ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tesseramenti_revisioni FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.tesseramenti_revisioni TO authenticated;
CREATE POLICY tesseramenti_revisioni_staff_p321 ON public.tesseramenti_revisioni
 FOR SELECT TO authenticated USING ((SELECT public.is_staff()));
CREATE FUNCTION public.proteggi_tesseramento_p321() RETURNS trigger
 LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.adesione_id IS DISTINCT FROM OLD.adesione_id
   OR NEW.ente IS DISTINCT FROM OLD.ente THEN
    RAISE EXCEPTION 'Identità della tessera immutabile' USING ERRCODE='P3702';
  END IF;
  NEW.revisione:=OLD.revisione+1;
 ELSE
  NEW.revisione:=1;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER proteggi_tesseramento_p321 BEFORE INSERT OR UPDATE ON public.tesseramenti
 FOR EACH ROW EXECUTE FUNCTION public.proteggi_tesseramento_p321();
REVOKE ALL ON FUNCTION public.proteggi_tesseramento_p321() FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.storico_tesseramento_p321() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 INSERT INTO public.tesseramenti_revisioni(tessera_id,adesione_id,revisione,operazione,dati,attore_id)
 VALUES(OLD.id,OLD.adesione_id,OLD.revisione,TG_OP,to_jsonb(OLD),auth.uid());
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER storico_tesseramento_p321 AFTER UPDATE OR DELETE ON public.tesseramenti
 FOR EACH ROW EXECUTE FUNCTION public.storico_tesseramento_p321();
REVOKE ALL ON FUNCTION public.storico_tesseramento_p321() FROM PUBLIC,anon,authenticated;
-- All client updates must present the expected revision. No direct PATCH.
REVOKE UPDATE ON public.tesseramenti FROM PUBLIC,anon,authenticated;
REVOKE UPDATE (id,adesione_id,ente,numero_tessera,emessa_il,scade_il,stato,note,revisione) ON public.tesseramenti FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.aggiorna_tesseramento_p321(p_id uuid,p_revisione bigint,p_adesione uuid,p_ente text,p_numero text,p_emessa date,p_scade date,p_stato text,p_note text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v uuid; t public.tesseramenti%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) THEN
  RAISE EXCEPTION 'Permessi insufficienti' USING ERRCODE='42501';
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(321,3701);
 SELECT * INTO t FROM public.tesseramenti WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR p_revisione IS DISTINCT FROM t.revisione THEN
  RAISE EXCEPTION 'Revisione non corrente' USING ERRCODE='P3701';
 END IF;
 IF p_adesione IS DISTINCT FROM t.adesione_id OR p_ente IS DISTINCT FROM t.ente THEN
  RAISE EXCEPTION 'Identità della tessera immutabile' USING ERRCODE='P3702';
 END IF;
 IF char_length(p_numero)>200 OR char_length(p_note)>8000 THEN RAISE EXCEPTION 'Dati non validi' USING ERRCODE='P3703'; END IF;
 UPDATE public.tesseramenti SET numero_tessera=nullif(btrim(p_numero),''),emessa_il=p_emessa,scade_il=p_scade,stato=p_stato,note=p_note
 WHERE id=p_id AND revisione=p_revisione RETURNING id INTO v;
 IF v IS NULL THEN RAISE EXCEPTION 'Revisione non corrente' USING ERRCODE='P3701'; END IF;
 RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.aggiorna_tesseramento_p321(uuid,bigint,uuid,text,text,date,date,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.aggiorna_tesseramento_p321(uuid,bigint,uuid,text,text,date,date,text,text) TO authenticated;
-- Keep existing view contract, append fields only.
CREATE OR REPLACE VIEW public.gest_elenco_tesseramenti WITH (security_invoker=true) AS
 SELECT t.id,t.adesione_id,t.ente,t.numero_tessera,t.emessa_il,t.scade_il,t.stato,t.note,
 p.cognome AS sort_cognome,p.nome AS sort_nome,t.revisione,
 CASE WHEN t.stato='sospesa' THEN 'sospesa'
 WHEN t.stato='da_emettere' THEN 'da_emettere'
 WHEN t.stato='scaduta' OR t.scade_il < (now() AT TIME ZONE 'Europe/Rome')::date THEN 'scaduta'
 WHEN t.emessa_il > (now() AT TIME ZONE 'Europe/Rome')::date THEN 'non_ancora_valida'
 WHEN t.scade_il <= (now() AT TIME ZONE 'Europe/Rome')::date+30 THEN 'in_scadenza'
 ELSE 'valida' END AS stato_effettivo
 FROM public.tesseramenti t JOIN public.adesioni a ON a.id=t.adesione_id JOIN public.persone p ON p.id=a.persona_id;
REVOKE INSERT,UPDATE,DELETE ON public.gest_elenco_tesseramenti,public.gest_soci_iscrivibili FROM PUBLIC,anon,authenticated;
-- Reminders use configured window and period-specific keys, catch up missed days.
CREATE OR REPLACE FUNCTION public.genera_promemoria_tessere() RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_count integer; v_today date:=(now() AT TIME ZONE 'Europe/Rome')::date;
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'Accesso negato' USING ERRCODE='42501'; END IF;
 INSERT INTO public.notifiche(utente_id,tipo,riferimento,titolo,messaggio)
 SELECT DISTINCT c.utente_id,'tesseramento',t.id::text||':'||t.scade_il::text||':'||d.soglia::text,
 'Scadenza tesseramento','Controlla il rinnovo della tessera con la segreteria.'
 FROM public.tesseramenti t JOIN public.adesioni a ON a.id=t.adesione_id
 JOIN public.collegamenti_persone c ON c.persona_id=a.persona_id
 JOIN auth.users u ON u.id=c.utente_id
 JOIN public.impostazioni_promemoria i ON i.tipo='tesseramento' AND i.attivo
 CROSS JOIN LATERAL (SELECT min(x) AS soglia FROM unnest(i.giorni_anticipo) x WHERE x>=t.scade_il-v_today AND x BETWEEN 0 AND 365) d
 WHERE t.stato='attiva' AND t.scade_il>=v_today AND t.emessa_il<=v_today AND (NOT t.numero_obbligatorio_snapshot OR nullif(btrim(t.numero_tessera),'') IS NOT NULL)
 AND a.stato IN ('attiva','da_perfezionare') AND d.soglia IS NOT NULL
 AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND NOT EXISTS(SELECT 1 FROM public.eliminazioni_account_pendenti e WHERE e.utente_id=c.utente_id)
 AND NOT EXISTS(SELECT 1 FROM public.notifiche n WHERE n.utente_id=c.utente_id AND n.tipo='tesseramento' AND n.riferimento=t.id::text||':'||d.soglia::text AND (n.creata_il AT TIME ZONE 'Europe/Rome')::date=v_today)
 ON CONFLICT(utente_id,tipo,riferimento) DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION public.genera_promemoria_tessere() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.genera_promemoria_tessere() TO service_role;

-- Configurazione esplicita: nessun ente, ambito o durata inventati.
CREATE TABLE public.enti_tesseramento_p321 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 nome text NOT NULL CHECK (btrim(nome)<>'' AND char_length(nome)<=200),
 ambito_numero text NOT NULL CHECK (ambito_numero IN ('globale','stagione','persona','non_univoco')),
 numero_obbligatorio boolean NOT NULL,
 numero_case_sensitive boolean NOT NULL,
 regola_scadenza text NOT NULL CHECK (regola_scadenza IN ('manuale','fine_stagione','giorni')),
 giorni_validita integer CHECK (giorni_validita BETWEEN 1 AND 3660),
 attivo boolean NOT NULL DEFAULT true,
 predefinito boolean NOT NULL DEFAULT false,
 CHECK ((regola_scadenza='giorni')=(giorni_validita IS NOT NULL)),
 CHECK (NOT predefinito OR attivo)
);
CREATE UNIQUE INDEX enti_tesseramento_nome_p321 ON public.enti_tesseramento_p321(lower(btrim(regexp_replace(nome,'[[:space:]]+',' ','g'))));
CREATE UNIQUE INDEX enti_tesseramento_default_p321 ON public.enti_tesseramento_p321(predefinito) WHERE predefinito;
ALTER TABLE public.enti_tesseramento_p321 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.enti_tesseramento_p321 FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.enti_tesseramento_p321 TO authenticated;
CREATE POLICY enti_tesseramento_staff_read ON public.enti_tesseramento_p321 FOR SELECT TO authenticated USING ((SELECT public.is_staff()));
CREATE POLICY enti_tesseramento_admin_insert ON public.enti_tesseramento_p321 FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()) AND (SELECT public.account_corrente_abilitato()));
CREATE POLICY enti_tesseramento_admin_update ON public.enti_tesseramento_p321 FOR UPDATE TO authenticated USING ((SELECT public.is_admin()) AND (SELECT public.account_corrente_abilitato())) WITH CHECK ((SELECT public.is_admin()) AND (SELECT public.account_corrente_abilitato()));
ALTER TABLE public.tesseramenti ADD COLUMN ente_id uuid REFERENCES public.enti_tesseramento_p321(id) ON DELETE RESTRICT;
ALTER TABLE public.tesseramenti ADD COLUMN numero_obbligatorio_snapshot boolean NOT NULL DEFAULT true;
ALTER TABLE public.tesseramenti_revisioni ADD COLUMN tipo text NOT NULL DEFAULT 'rettifica' CHECK(tipo IN ('rettifica','rinnovo','eliminazione'));
ALTER TABLE public.tesseramenti_revisioni ADD CONSTRAINT tess_revisioni_attore_fk FOREIGN KEY(attore_id) REFERENCES auth.users(id) ON DELETE SET NULL;
-- Keys per operation, no raw personal payload and cascade with lawful deletion.
CREATE TABLE public.tesseramenti_richieste_p321 (
 id uuid PRIMARY KEY, adesione_id uuid NOT NULL REFERENCES public.adesioni(id) ON DELETE CASCADE,
 attore_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 tessera_id uuid NOT NULL, impronta text NOT NULL CHECK(char_length(impronta)=64 AND impronta !~ '[^0-9a-f]')
);
ALTER TABLE public.tesseramenti_richieste_p321 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tesseramenti_richieste_p321 FROM PUBLIC,anon,authenticated;
-- Serializes low-volume association writes with eligibility checks. No structural read RPC.
CREATE FUNCTION public.blocco_tess_p321() RETURNS void LANGUAGE sql VOLATILE SET search_path TO '' AS $$
 SELECT pg_catalog.pg_advisory_xact_lock(321,3701);
$$;
REVOKE ALL ON FUNCTION public.blocco_tess_p321() FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.proteggi_ente_tess_p321() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 PERFORM public.blocco_tess_p321();
 NEW.nome:=btrim(regexp_replace(NEW.nome,'[[:space:]]+',' ','g'));
 IF TG_OP='UPDATE' AND (NEW.id,NEW.nome,NEW.ambito_numero,NEW.numero_case_sensitive,NEW.numero_obbligatorio)
  IS DISTINCT FROM (OLD.id,OLD.nome,OLD.ambito_numero,OLD.numero_case_sensitive,OLD.numero_obbligatorio)
  AND (EXISTS(SELECT 1 FROM public.tesseramenti t WHERE t.ente_id=OLD.id)
   OR EXISTS(SELECT 1 FROM public.tesseramenti_revisioni h WHERE h.dati->>'ente_id'=OLD.id::text)) THEN
  RAISE EXCEPTION 'Identità e numerazione ente già utilizzate' USING ERRCODE='P3702';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER proteggi_ente_tess_p321 BEFORE INSERT OR UPDATE ON public.enti_tesseramento_p321 FOR EACH ROW EXECUTE FUNCTION public.proteggi_ente_tess_p321();
REVOKE ALL ON FUNCTION public.proteggi_ente_tess_p321() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.proteggi_tesseramento_p321() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE e public.enti_tesseramento_p321%ROWTYPE; a public.adesioni%ROWTYPE; n text;
BEGIN
 PERFORM public.blocco_tess_p321();
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.adesione_id IS DISTINCT FROM OLD.adesione_id
   OR NEW.ente IS DISTINCT FROM OLD.ente OR NEW.ente_id IS DISTINCT FROM OLD.ente_id OR NEW.numero_obbligatorio_snapshot IS DISTINCT FROM OLD.numero_obbligatorio_snapshot THEN
    RAISE EXCEPTION 'Identità della tessera immutabile' USING ERRCODE='P3702';
  END IF;
  NEW.revisione:=OLD.revisione+1;
 ELSE
  NEW.revisione:=1;
 END IF;
 NEW.numero_tessera:=nullif(btrim(NEW.numero_tessera),'');
 IF NEW.stato='attiva' AND (NEW.emessa_il IS NULL OR NEW.emessa_il>(now() AT TIME ZONE 'Europe/Rome')::date) THEN
  RAISE EXCEPTION 'Data di emissione effettiva obbligatoria' USING ERRCODE='P3703';
 END IF;
 IF NEW.ente_id IS NOT NULL THEN
  SELECT * INTO e FROM public.enti_tesseramento_p321 WHERE id=NEW.ente_id;
  IF NOT FOUND OR NEW.ente IS DISTINCT FROM e.nome OR (TG_OP='INSERT' AND NOT e.attivo) THEN
   RAISE EXCEPTION 'Ente non configurato o non attivo' USING ERRCODE='P3703';
  END IF;
  NEW.numero_obbligatorio_snapshot:=e.numero_obbligatorio;
  IF NEW.stato<>'da_emettere' AND e.numero_obbligatorio AND NEW.numero_tessera IS NULL THEN
   RAISE EXCEPTION 'Numero tessera obbligatorio per l’ente' USING ERRCODE='P3703';
  END IF;
  IF NEW.numero_tessera IS NOT NULL AND e.ambito_numero<>'non_univoco' THEN
   SELECT * INTO a FROM public.adesioni WHERE id=NEW.adesione_id;
   n:=CASE WHEN e.numero_case_sensitive THEN NEW.numero_tessera ELSE lower(NEW.numero_tessera) END;
   IF EXISTS(SELECT 1 FROM public.tesseramenti t JOIN public.adesioni m ON m.id=t.adesione_id
    WHERE t.id<>NEW.id AND (t.ente_id=e.id OR (t.ente_id IS NULL AND lower(btrim(regexp_replace(t.ente,'[[:space:]]+',' ','g')))=lower(e.nome)))
    AND (CASE WHEN e.numero_case_sensitive THEN btrim(t.numero_tessera) ELSE lower(btrim(t.numero_tessera)) END)=n
    AND (e.ambito_numero='globale' OR (e.ambito_numero='stagione' AND m.stagione_id=a.stagione_id)
     OR (e.ambito_numero='persona' AND m.persona_id<>a.persona_id))) THEN
    RAISE EXCEPTION 'Numero tessera già assegnato nell’ambito configurato' USING ERRCODE='23505';
   END IF;
  END IF;
 ELSE
  NEW.numero_obbligatorio_snapshot:=true;
  IF NEW.stato='attiva' AND NEW.numero_tessera IS NULL THEN RAISE EXCEPTION 'Numero obbligatorio per tessera senza ente configurato' USING ERRCODE='P3703'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER proteggi_tesseramento_p321 ON public.tesseramenti;
CREATE TRIGGER proteggi_tesseramento_p321 BEFORE INSERT OR UPDATE OR DELETE ON public.tesseramenti FOR EACH ROW EXECUTE FUNCTION public.proteggi_tesseramento_p321();
-- Prevent moving the member/season through the parent adhesion.
CREATE FUNCTION public.proteggi_adesione_tess_p321() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 PERFORM public.blocco_tess_p321();
 IF (NEW.persona_id,NEW.stagione_id) IS DISTINCT FROM (OLD.persona_id,OLD.stagione_id)
 AND (EXISTS(SELECT 1 FROM public.tesseramenti WHERE adesione_id=OLD.id)
 OR EXISTS(SELECT 1 FROM public.tesseramenti_revisioni WHERE adesione_id=OLD.id)) THEN
  RAISE EXCEPTION 'Adesione collegata a tesseramenti: identità immutabile' USING ERRCODE='P3702';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER proteggi_adesione_tess_p321 BEFORE UPDATE OF persona_id,stagione_id,stato ON public.adesioni FOR EACH ROW EXECUTE FUNCTION public.proteggi_adesione_tess_p321();
REVOKE ALL ON FUNCTION public.proteggi_adesione_tess_p321() FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.serializza_iscrizione_tess_p321() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF NEW.stato='iscritto' THEN PERFORM public.blocco_tess_p321(); END IF;
 RETURN NEW;
END $$;
-- Alphabetically before existing eligibility validation trigger.
CREATE TRIGGER aaa_serializza_iscrizione_tess_p321 BEFORE INSERT OR UPDATE OF persona_id,edizione_id,stato ON public.iscrizioni_corsi FOR EACH ROW EXECUTE FUNCTION public.serializza_iscrizione_tess_p321();
REVOKE ALL ON FUNCTION public.serializza_iscrizione_tess_p321() FROM PUBLIC,anon,authenticated;
-- The existing removal RPC checks linked registrations under the same lock.
DO $guard$
DECLARE d text; anchor text:='target:=to_regclass(format(''public.%I'',p_tabella));';
BEGIN
 SELECT pg_get_functiondef('public.rimuovi_record_gestionale(text,uuid)'::regprocedure) INTO d;
 IF strpos(d,anchor)=0 THEN RAISE EXCEPTION 'Removal RPC changed: review candidate'; END IF;
 EXECUTE replace(d,anchor,'IF p_tabella=''tesseramenti'' THEN PERFORM public.blocco_tess_p321(); END IF; '||anchor);
END $guard$;
-- No direct authenticated insert or patch. Create through bounded atomic RPC.
REVOKE INSERT ON public.tesseramenti FROM PUBLIC,anon,authenticated;
REVOKE INSERT(id,adesione_id,ente,numero_tessera,emessa_il,scade_il,stato,note,revisione,ente_id) ON public.tesseramenti FROM PUBLIC,anon,authenticated;
REVOKE INSERT(numero_obbligatorio_snapshot) ON public.tesseramenti FROM PUBLIC,anon,authenticated;
REVOKE UPDATE(ente_id,numero_obbligatorio_snapshot) ON public.tesseramenti FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.registra_tesseramenti_p321(p_ente uuid,p_righe jsonb) RETURNS uuid[]
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE e public.enti_tesseramento_p321%ROWTYPE; a public.adesioni%ROWTYPE; x record; prior public.tesseramenti_richieste_p321%ROWTYPE;
 v uuid; fingerprint text; results uuid[]:=ARRAY[]::uuid[];
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) THEN RAISE EXCEPTION 'Permessi insufficienti' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_righe) IS DISTINCT FROM 'array' OR jsonb_array_length(p_righe) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Elenco non valido' USING ERRCODE='P3703'; END IF;
 PERFORM public.blocco_tess_p321();
 SELECT * INTO e FROM public.enti_tesseramento_p321 WHERE id=p_ente;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ente non configurato' USING ERRCODE='P3703'; END IF;
 IF (SELECT count(DISTINCT j->>'richiesta_id') FROM jsonb_array_elements(p_righe) j)<>jsonb_array_length(p_righe) THEN RAISE EXCEPTION 'Richieste duplicate' USING ERRCODE='P3703'; END IF;
 FOR x IN SELECT * FROM jsonb_to_recordset(p_righe) AS r(richiesta_id uuid,adesione_id uuid,numero text,emessa date,scade date,stato text,note text) LOOP
  IF x.richiesta_id IS NULL OR x.adesione_id IS NULL OR x.scade IS NULL OR x.stato IS NULL OR char_length(x.numero)>200 OR char_length(x.note)>8000 THEN RAISE EXCEPTION 'Dati non validi' USING ERRCODE='P3703'; END IF;
  x.numero:=nullif(btrim(x.numero),'');
  fingerprint:=encode(sha256(convert_to(jsonb_build_array(p_ente,x.adesione_id,x.numero,x.emessa,x.scade,x.stato,x.note)::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.tesseramenti_richieste_p321 WHERE id=x.richiesta_id;
  IF FOUND THEN
   IF prior.attore_id IS DISTINCT FROM auth.uid() OR prior.impronta IS DISTINCT FROM fingerprint OR NOT EXISTS(SELECT 1 FROM public.tesseramenti WHERE id=prior.tessera_id) THEN RAISE EXCEPTION 'Richiesta già utilizzata' USING ERRCODE='P3704'; END IF;
   results:=array_append(results,prior.tessera_id); CONTINUE;
  END IF;
  SELECT * INTO a FROM public.adesioni WHERE id=x.adesione_id;
  IF NOT FOUND OR a.stato NOT IN ('attiva','da_perfezionare') OR NOT e.attivo THEN RAISE EXCEPTION 'Adesione o ente non disponibile' USING ERRCODE='P3703'; END IF;
  INSERT INTO public.tesseramenti(adesione_id,ente_id,ente,numero_tessera,emessa_il,scade_il,stato,note)
  VALUES(a.id,e.id,e.nome,x.numero,x.emessa,x.scade,x.stato,x.note) RETURNING id INTO v;
  INSERT INTO public.tesseramenti_richieste_p321(id,adesione_id,attore_id,tessera_id,impronta) VALUES(x.richiesta_id,a.id,auth.uid(),v,fingerprint);
  results:=array_append(results,v);
 END LOOP;
 RETURN results;
END $$;
REVOKE ALL ON FUNCTION public.registra_tesseramenti_p321(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.registra_tesseramenti_p321(uuid,jsonb) TO authenticated;
-- Renewal in place plus immutable previous period, never replace current validity with a future period.
CREATE FUNCTION public.rinnova_tesseramento_p321(p_id uuid,p_revisione bigint,p_adesione uuid,p_ente text,p_numero text,p_emessa date,p_scade date,p_note text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE t public.tesseramenti%ROWTYPE; v uuid;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) THEN RAISE EXCEPTION 'Permessi insufficienti' USING ERRCODE='42501'; END IF;
 PERFORM public.blocco_tess_p321();
 SELECT * INTO t FROM public.tesseramenti WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR p_revisione IS DISTINCT FROM t.revisione THEN RAISE EXCEPTION 'Revisione non corrente' USING ERRCODE='P3701'; END IF;
 IF t.stato IN ('sospesa','da_emettere') OR p_emessa IS NULL OR p_emessa>(now() AT TIME ZONE 'Europe/Rome')::date OR p_scade IS NULL OR p_scade<=t.scade_il THEN RAISE EXCEPTION 'Rinnovo non valido: controlla stato e periodo effettivo' USING ERRCODE='P3703'; END IF;
 v:=public.aggiorna_tesseramento_p321(p_id,p_revisione,p_adesione,p_ente,p_numero,p_emessa,p_scade,'attiva',p_note);
 UPDATE public.tesseramenti_revisioni SET tipo='rinnovo' WHERE tessera_id=p_id AND revisione=p_revisione;
 RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.rinnova_tesseramento_p321(uuid,bigint,uuid,text,text,date,date,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rinnova_tesseramento_p321(uuid,bigint,uuid,text,text,date,date,text) TO authenticated;
-- Existing delete paths remain accountable; history cascades when its adhesion is lawfully erased.
CREATE OR REPLACE FUNCTION public.storico_tesseramento_p321() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 INSERT INTO public.tesseramenti_revisioni(tessera_id,adesione_id,revisione,operazione,dati,attore_id,tipo)
 VALUES(OLD.id,OLD.adesione_id,OLD.revisione,TG_OP,to_jsonb(OLD),auth.uid(),CASE WHEN TG_OP='DELETE' THEN 'eliminazione' ELSE 'rettifica' END);
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;


-- Include new tables in the pre-existing account-erasure plan, not just cascade:
-- preserve other members' revision snapshots and anonymize only their erased actor.
DO $privacy$
DECLARE d text; a text;
BEGIN
 SELECT pg_get_functiondef('public.admin_piano_eliminazione_0016(uuid)'::regprocedure) INTO d;
 a:='(''tesseramenti'',''adesione_id=ANY($5)''),';
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'Account plan changed: review'; END IF;
 d:=replace(d,a,a||E'\n  (''tesseramenti_revisioni'',''adesione_id=ANY($5)''),\n  (''tesseramenti_richieste_p321'',''adesione_id=ANY($5) OR attore_id=$1''),');
 a:='raw_plan:=jsonb_build_object(';
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'Account plan fingerprint changed: review'; END IF;
 d:=replace(d,a,
 'extra:=jsonb_set(extra,''{riferimenti_anonimizzati}'',to_jsonb(coalesce((extra->>''riferimenti_anonimizzati'')::bigint,0)+(SELECT count(*) FROM public.tesseramenti_revisioni WHERE attore_id=p_utente AND NOT(adesione_id=ANY(v_adesioni))))); '||
 'impronta:=impronta||jsonb_build_object(''tess_attore_storico'',(SELECT coalesce(jsonb_agg(md5(to_jsonb(h)::text) ORDER BY h.id),''[]''::jsonb) FROM public.tesseramenti_revisioni h WHERE h.attore_id=p_utente AND NOT(h.adesione_id=ANY(v_adesioni)))); '||a);
 EXECUTE d;
 SELECT pg_get_functiondef('public.admin_avvia_eliminazione_account(uuid,text,text)'::regprocedure) INTO d;
 a:='PERFORM 1 FROM auth.users WHERE id=p_utente FOR UPDATE;';
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'Account erase lock changed: review'; END IF;
 d:=replace(d,a,'PERFORM public.blocco_tess_p321(); '||a);
 a:='public.tesseramenti IN SHARE ROW EXCLUSIVE MODE;';
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'Account erase table lock changed: review'; END IF;
 d:=replace(d,a,'public.tesseramenti,public.tesseramenti_revisioni,public.tesseramenti_richieste_p321 IN SHARE ROW EXCLUSIVE MODE;');
 a:='IF EXISTS(SELECT 1 FROM public.admin_fk_dipendenze(''auth'',''users'',p_utente))';
 IF strpos(d,a)=0 THEN RAISE EXCEPTION 'Account erase residual FK check changed: review'; END IF;
 d:=replace(d,a,'UPDATE public.tesseramenti_revisioni SET attore_id=NULL WHERE attore_id=p_utente; DELETE FROM public.tesseramenti_richieste_p321 WHERE attore_id=p_utente; '||a);
 EXECUTE d;
END $privacy$;


-- Acquire the shared advisory lock before PostgreSQL locks target rows.
-- Existing row triggers retain defense in depth; avoid inverted row/advisory locks.
CREATE FUNCTION public.serializza_scrittura_tess_p321() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 PERFORM public.blocco_tess_p321();
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.serializza_scrittura_tess_p321() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER aaa_tess_statement_lock BEFORE INSERT OR UPDATE OR DELETE ON public.tesseramenti
 FOR EACH STATEMENT EXECUTE FUNCTION public.serializza_scrittura_tess_p321();
CREATE TRIGGER aaa_tess_statement_lock BEFORE INSERT OR UPDATE OR DELETE ON public.adesioni
 FOR EACH STATEMENT EXECUTE FUNCTION public.serializza_scrittura_tess_p321();
CREATE TRIGGER aaa_tess_statement_lock BEFORE INSERT OR UPDATE OR DELETE ON public.enti_tesseramento_p321
 FOR EACH STATEMENT EXECUTE FUNCTION public.serializza_scrittura_tess_p321();
CREATE TRIGGER aaa_tess_statement_lock BEFORE INSERT OR UPDATE OR DELETE ON public.iscrizioni_corsi
 FOR EACH STATEMENT EXECUTE FUNCTION public.serializza_scrittura_tess_p321();

-- Shared AUD-015/TESS-002 eligibility: no implicit validity for incomplete legacy cards.
CREATE OR REPLACE VIEW public.gest_soci_iscrivibili WITH (security_invoker=true) AS
 SELECT a.persona_id,a.stagione_id,p.cognome,p.nome FROM public.adesioni a JOIN public.persone p ON p.id=a.persona_id
 WHERE a.stato='attiva' AND EXISTS(SELECT 1 FROM public.tesseramenti t WHERE t.adesione_id=a.id AND t.stato='attiva'
 AND t.scade_il >= (now() AT TIME ZONE 'Europe/Rome')::date AND t.emessa_il <= (now() AT TIME ZONE 'Europe/Rome')::date
 AND (NOT t.numero_obbligatorio_snapshot OR nullif(btrim(t.numero_tessera),'') IS NOT NULL));
CREATE OR REPLACE VIEW public.gest_elenco_tesseramenti WITH (security_invoker=true) AS
 SELECT t.id,t.adesione_id,t.ente,t.numero_tessera,t.emessa_il,t.scade_il,t.stato,t.note,
 p.cognome AS sort_cognome,p.nome AS sort_nome,t.revisione,
 CASE WHEN t.stato='sospesa' THEN 'sospesa'
 WHEN t.stato='da_emettere' THEN 'da_emettere'
 WHEN t.stato='scaduta' OR t.scade_il < (now() AT TIME ZONE 'Europe/Rome')::date THEN 'scaduta'
 WHEN t.emessa_il IS NULL OR (t.numero_obbligatorio_snapshot AND nullif(btrim(t.numero_tessera),'') IS NULL) THEN 'non_verificabile'
 WHEN t.emessa_il > (now() AT TIME ZONE 'Europe/Rome')::date THEN 'non_ancora_valida'
 WHEN t.scade_il <= (now() AT TIME ZONE 'Europe/Rome')::date+30 THEN 'in_scadenza'
 ELSE 'valida' END AS stato_effettivo,t.ente_id,t.numero_obbligatorio_snapshot
 FROM public.tesseramenti t JOIN public.adesioni a ON a.id=t.adesione_id JOIN public.persone p ON p.id=a.persona_id;

-- Remove only the two superseded guards AFTER the stronger replacements exist.
DO $replacement$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_index WHERE indexrelid=to_regclass('public.tesseramenti_adesione_ente_normalizzato_p321') AND indisunique AND indisvalid AND indisready)
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.tesseramenti'::regclass AND tgname='proteggi_tesseramento_p321' AND tgenabled='O' AND tgfoid=to_regprocedure('public.proteggi_tesseramento_p321()')) THEN RAISE EXCEPTION 'Replacement protections missing'; END IF;
END $replacement$;
DROP TRIGGER valida_tessera_p321 ON public.tesseramenti;
DROP FUNCTION public.valida_tessera_p321();
DROP INDEX public.tesseramenti_ente_normalizzato_p321;

COMMIT;
