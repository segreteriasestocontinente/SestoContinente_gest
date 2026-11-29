-- Isolated candidate only. No data rewrite or deletion.
-- Existing collisions abort the transaction via CREATE UNIQUE INDEX.
BEGIN;
CREATE UNIQUE INDEX attrezzature_codice_normalizzato_univoco
 ON public.attrezzature (upper(btrim(codice)));
CREATE UNIQUE INDEX certificati_documento_univoco
 ON public.certificati_medici (documento_id) WHERE documento_id IS NOT NULL;
-- One personal account per identity, one identity per personal account.
-- Tutor links are intentionally excluded: they can legitimately be multiple.
CREATE UNIQUE INDEX collegamenti_un_titolare_per_persona
 ON public.collegamenti_persone (persona_id) WHERE relazione='titolare';
CREATE UNIQUE INDEX collegamenti_una_persona_per_titolare
 ON public.collegamenti_persone (utente_id) WHERE relazione='titolare';
COMMIT;
-- Do not apply until real schema replay, tutor paths and account migration
-- tests pass. No unique name/date, payment amount/date, or file name index:
-- those are not reliable identifiers. Active applications across accounts
-- require a privacy-preserving resolution flow rather than silent rejection.
