-- No changes to historical files or RLS. Fingerprint is scoped to the intended destination.
BEGIN;
ALTER TABLE public.documenti ADD COLUMN impronta_invii_p0 text
 CHECK(impronta_invii_p0 IS NULL OR impronta_invii_p0 ~ '^[0-9a-f]{64}$');
CREATE UNIQUE INDEX documenti_contenuto_destinazione_p0
 ON public.documenti (ambito,visibilita,utente_id,persona_id,edizione_id,programma_versione_id,lower(btrim(categoria)),impronta_invii_p0)
 NULLS NOT DISTINCT WHERE impronta_invii_p0 IS NOT NULL AND categoria<>'Certificato medico';
CREATE UNIQUE INDEX certificati_contenuto_persona_p0
 ON public.documenti (persona_id,impronta_invii_p0)
 WHERE impronta_invii_p0 IS NOT NULL AND categoria='Certificato medico' AND persona_id IS NOT NULL;
-- P0: a member may not claim another person's document destination,
-- including the uniqueness namespace of a medical document fingerprint.
CREATE POLICY documenti_destinazione_persona_p0 ON public.documenti
 AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (public.is_staff() OR persona_id IS NULL OR public.owns_person(persona_id));

-- New document reservations and bytes are accepted only from the trusted server.
-- The session actor is supplied by the server, never taken from form fields.
CREATE FUNCTION public.riserva_documento_verificato_p0(p_attore uuid,p_dati jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
SET "request.jwt.claim.sub" TO '' AS $$
DECLARE d public.documenti%ROWTYPE; v_id uuid; staff boolean; admin boolean; medico boolean; ext text;
BEGIN
 PERFORM set_config('request.jwt.claim.sub',p_attore::text,true);
 IF p_attore IS NULL OR auth.uid() IS DISTINCT FROM p_attore OR NOT public.account_corrente_abilitato()
 THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 staff:=public.is_staff(); admin:=public.is_admin();
 SELECT * INTO d FROM jsonb_populate_record(NULL::public.documenti,p_dati);
 medico:=lower(btrim(d.categoria))='certificato medico';
 ext:=CASE d.mime WHEN 'application/pdf' THEN 'pdf' WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' END;
 IF d.caricato_da IS DISTINCT FROM p_attore OR nullif(btrim(d.nome),'') IS NULL OR length(d.nome)>150
 OR nullif(btrim(d.categoria),'') IS NULL OR length(d.categoria)>80 OR ext IS NULL
 OR d.impronta_invii_p0 IS NULL OR d.impronta_invii_p0 !~ '^[a-f0-9]{64}$'
 OR d.dimensione_bytes IS NULL OR d.dimensione_bytes<=0
 OR d.dimensione_bytes>(CASE WHEN medico THEN 10485760 ELSE 3145728 END)
 OR d.percorso_storage IS NULL
 OR d.percorso_storage !~ ('^'||p_attore::text||(CASE WHEN medico THEN '/certificati/' ELSE '/' END)||'[a-f0-9]{64}[.]'||ext||'$')
 THEN RAISE EXCEPTION 'Documento non valido' USING ERRCODE='22023'; END IF;
 IF medico THEN
  IF NOT coalesce(d.categoria='Certificato medico' AND d.ambito='personale' AND d.visibilita='proprietario'
    AND d.utente_id=p_attore AND d.persona_id IS NOT NULL AND d.edizione_id IS NULL AND d.programma_versione_id IS NULL
    AND d.mime IN ('application/pdf','image/jpeg') AND (staff OR public.owns_person(d.persona_id)),false)
  THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 ELSE
  IF NOT staff AND NOT coalesce(d.ambito='personale' AND d.visibilita='proprietario' AND d.utente_id=p_attore AND d.persona_id IS NULL,false)
  THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  IF NOT coalesce(
     (d.ambito='personale' AND d.utente_id IS NOT NULL AND d.visibilita IN ('staff','proprietario')
       AND d.edizione_id IS NULL AND d.programma_versione_id IS NULL
       AND (d.persona_id IS NULL OR EXISTS(SELECT 1 FROM public.collegamenti_persone c WHERE c.persona_id=d.persona_id AND c.utente_id=d.utente_id)))
     OR (d.ambito='amministrativo' AND d.visibilita='staff' AND num_nonnulls(d.utente_id,d.persona_id,d.edizione_id,d.programma_versione_id)=0)
     OR (d.ambito='associazione' AND (d.visibilita='staff' OR (d.visibilita='soci' AND admin)) AND num_nonnulls(d.utente_id,d.persona_id,d.edizione_id,d.programma_versione_id)=0)
     OR (d.ambito='didattica' AND d.utente_id IS NULL AND d.persona_id IS NULL AND num_nonnulls(d.edizione_id,d.programma_versione_id)>0
       AND (d.visibilita IN ('staff','istruttori') OR (d.visibilita='soci' AND d.edizione_id IS NOT NULL))),false)
  THEN RAISE EXCEPTION 'Destinazione non autorizzata' USING ERRCODE='42501'; END IF;
 END IF;
 INSERT INTO public.documenti(nome,categoria,ambito,visibilita,utente_id,persona_id,edizione_id,programma_versione_id,
  percorso_storage,mime,dimensione_bytes,caricato_da,scadenza_conservazione,impronta_invii_p0)
 VALUES(d.nome,d.categoria,d.ambito,d.visibilita,d.utente_id,d.persona_id,d.edizione_id,d.programma_versione_id,
  d.percorso_storage,d.mime,d.dimensione_bytes,p_attore,d.scadenza_conservazione,d.impronta_invii_p0) RETURNING id INTO v_id;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.riserva_documento_verificato_p0(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.riserva_documento_verificato_p0(uuid,jsonb) TO service_role;
REVOKE INSERT,UPDATE,TRUNCATE ON public.documenti FROM anon,authenticated;
GRANT UPDATE(nome,categoria) ON public.documenti TO authenticated;
-- Existing files remain readable under existing RLS; existing admin deletion remains unchanged.
CREATE POLICY documenti_upload_server_p0 ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated,anon
 WITH CHECK(bucket_id<>'sesto-documenti');

COMMIT;
-- Server-computed SHA-256 covers exact bytes in an authorized destination.
-- No global hash lookup, no cross-person deduplication, no automatic data deletion.
-- Legacy files and raw API writes without fingerprint require separate reconciliation.
