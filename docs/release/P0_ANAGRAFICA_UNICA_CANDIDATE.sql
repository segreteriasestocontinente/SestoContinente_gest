-- P0 / issue 17. Candidate only; do not run against production.
-- Generate the canonical migration with the Supabase CLI after isolated QA.
-- Existing index persone_cf_univoco remains in place.
-- A unique expression index also catches concurrent writes and bypasses of UI.
BEGIN;
DO $$
BEGIN
 IF EXISTS (
   SELECT upper(btrim(codice_fiscale)) FROM public.persone
   WHERE codice_fiscale IS NOT NULL
   GROUP BY 1 HAVING count(*) > 1
 ) THEN
   RAISE EXCEPTION 'Conflitti CF normalizzato: riconciliazione manuale necessaria';
 END IF;
END $$;
CREATE UNIQUE INDEX persone_cf_normalizzato_univoco
 ON public.persone (upper(btrim(codice_fiscale)))
 WHERE codice_fiscale IS NOT NULL;
COMMIT;
-- Scope: non-null CF, case and surrounding spaces, all writes.
-- Not a solution for unverified identity, missing CF, incorrect CF,
-- tutor identity, or explicit linking of existing applications.
-- No data rewritten or deleted; no RLS, RPC or account changes.
