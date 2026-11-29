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
COMMIT;
-- Server-computed SHA-256 covers exact bytes in an authorized destination.
-- No global hash lookup, no cross-person deduplication, no automatic data deletion.
-- Legacy files and raw API writes without fingerprint require separate reconciliation.
