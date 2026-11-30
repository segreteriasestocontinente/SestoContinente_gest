-- Sesto Continente 3.2.1 / TESS phase 1. Candidate only, no production application.
BEGIN;
-- Fail rather than silently reconcile ambiguous historical rows.
CREATE UNIQUE INDEX tesseramenti_adesione_ente_normalizzato_p321
 ON public.tesseramenti (adesione_id, lower(regexp_replace(btrim(ente), '[[:space:]]+', ' ', 'g')));
ALTER TABLE public.tesseramenti ADD CONSTRAINT tesseramenti_ente_non_vuoto_p321 CHECK (btrim(ente) <> '');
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
 SELECT * INTO t FROM public.tesseramenti WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR p_revisione IS DISTINCT FROM t.revisione THEN
  RAISE EXCEPTION 'Revisione non corrente' USING ERRCODE='P3701';
 END IF;
 IF p_adesione IS DISTINCT FROM t.adesione_id OR p_ente IS DISTINCT FROM t.ente THEN
  RAISE EXCEPTION 'Identità della tessera immutabile' USING ERRCODE='P3702';
 END IF;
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
 WHERE t.stato='attiva' AND t.scade_il>=v_today AND (t.emessa_il IS NULL OR t.emessa_il<=v_today)
 AND a.stato IN ('attiva','da_perfezionare') AND d.soglia IS NOT NULL
 AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND NOT EXISTS(SELECT 1 FROM public.eliminazioni_account_pendenti e WHERE e.utente_id=c.utente_id)
 ON CONFLICT(utente_id,tipo,riferimento) DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION public.genera_promemoria_tessere() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.genera_promemoria_tessere() TO service_role;
COMMIT;
