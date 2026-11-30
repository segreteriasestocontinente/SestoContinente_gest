-- 3.2.1 candidate: only apply after isolated QA and explicit release authorization.
BEGIN;
-- Resume only an exact reservation owned by the original, still authorized actor.
CREATE FUNCTION public.riprendi_certificato_p321(p_attore uuid,p_dati jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE d public.documenti%ROWTYPE; v uuid;
BEGIN
 IF p_attore IS NULL OR NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p_attore AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now()))
 OR EXISTS(SELECT 1 FROM public.eliminazioni_account_pendenti e WHERE e.utente_id=p_attore)
 THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM jsonb_populate_record(NULL::public.documenti,p_dati);
 IF NOT coalesce(d.caricato_da=p_attore AND d.utente_id=p_attore AND d.persona_id IS NOT NULL AND d.categoria='Certificato medico'
 AND d.ambito='personale' AND d.visibilita='proprietario' AND d.edizione_id IS NULL AND d.programma_versione_id IS NULL
 AND d.mime IN ('application/pdf','image/jpeg') AND d.dimensione_bytes BETWEEN 1 AND 10485760
 AND d.impronta_invii_p0 ~ '^[0-9a-f]{64}$'
 AND d.percorso_storage ~ ('^'||p_attore::text||'/certificati/[0-9a-f]{64}[.]'||CASE WHEN d.mime='application/pdf' THEN 'pdf' ELSE 'jpg' END||'$')
 AND (EXISTS(SELECT 1 FROM public.ruoli_utente r WHERE r.utente_id=p_attore AND r.ruolo IN ('amministratore','segreteria'))
 OR EXISTS(SELECT 1 FROM public.collegamenti_persone c WHERE c.utente_id=p_attore AND c.persona_id=d.persona_id)),false)
 THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 SELECT x.id INTO v FROM public.documenti x
 WHERE x.caricato_da=p_attore AND x.utente_id=p_attore AND x.persona_id=d.persona_id
 AND x.categoria=d.categoria AND x.ambito=d.ambito AND x.visibilita=d.visibilita
 AND x.edizione_id IS NULL AND x.programma_versione_id IS NULL
 AND x.nome=d.nome AND x.percorso_storage=d.percorso_storage AND x.impronta_invii_p0=d.impronta_invii_p0
 AND x.mime=d.mime AND x.dimensione_bytes=d.dimensione_bytes;
 RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.riprendi_certificato_p321(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.riprendi_certificato_p321(uuid,jsonb) TO service_role;
-- Idempotent finalization; serialize on reservation and never delete bytes on ambiguity.
CREATE OR REPLACE FUNCTION public.registra_certificato_personale(p_persona uuid,p_documento uuid,p_rilasciato date,p_scade date)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v uuid; existing public.certificati_medici%ROWTYPE;
BEGIN
 IF NOT coalesce(public.owns_person(p_persona) OR public.is_staff(),false)
 OR p_rilasciato IS NULL OR p_scade IS NULL OR p_rilasciato>current_date OR p_scade<p_rilasciato
 THEN RAISE EXCEPTION 'Dati non validi'; END IF;
 PERFORM 1 FROM public.documenti WHERE id=p_documento AND caricato_da=auth.uid() AND persona_id=p_persona
 AND split_part(percorso_storage,'/',2)='certificati'
 AND EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='sesto-documenti' AND o.name=documenti.percorso_storage) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Documento non disponibile'; END IF;
 SELECT * INTO existing FROM public.certificati_medici WHERE documento_id=p_documento;
 IF FOUND THEN
  IF existing.persona_id=p_persona AND existing.rilasciato_il=p_rilasciato AND existing.scade_il=p_scade THEN RETURN existing.id; END IF;
  RAISE EXCEPTION 'Documento già registrato con dati differenti';
 END IF;
 INSERT INTO public.certificati_medici(persona_id,documento_id,rilasciato_il,scade_il)
 VALUES(p_persona,p_documento,p_rilasciato,p_scade) RETURNING id INTO v;
 RETURN v;
END $$;
-- Generic archive cleanup must never destroy an in-flight medical reservation.
CREATE OR REPLACE FUNCTION public.annulla_upload_documento(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Accesso negato'; END IF;
 DELETE FROM public.documenti WHERE id=p_id AND caricato_da=auth.uid()
 AND caricato_il>now()-interval '10 minutes'
 AND NOT sesto_internal.documento_sanitario(id) AND split_part(percorso_storage,'/',2)<>'certificati'
 AND NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='sesto-documenti' AND o.name=documenti.percorso_storage);
END $$;
-- A new medical reservation remains recoverable rather than being removed
-- concurrently by the general archive DELETE action. Historical rows unchanged.
CREATE POLICY documenti_prenotazione_medica_p321 ON public.documenti AS RESTRICTIVE FOR DELETE TO authenticated
 USING (NOT (categoria='Certificato medico' AND impronta_invii_p0 IS NOT NULL));
-- Match admin-only metadata UI even on direct PostgREST calls.
ALTER POLICY documenti_upd ON public.documenti USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
CREATE OR REPLACE FUNCTION public.proteggi_file_medico() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF sesto_internal.documento_sanitario(old.id) AND (new.categoria,new.ambito,new.visibilita,new.percorso_storage,new.persona_id,new.utente_id,new.mime)
 IS DISTINCT FROM (old.categoria,old.ambito,old.visibilita,old.percorso_storage,old.persona_id,old.utente_id,old.mime)
 THEN RAISE EXCEPTION 'Documento medico protetto'; END IF;
 IF NOT sesto_internal.documento_sanitario(old.id) AND lower(btrim(new.categoria))='certificato medico'
 THEN RAISE EXCEPTION 'Usare il caricamento dedicato ai certificati medici' USING ERRCODE='42501'; END IF;
 RETURN new;
END $$;
COMMIT;
