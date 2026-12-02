-- DRAFT CDA-A/B only. No data migration. Not approved for production.
BEGIN;
CREATE TABLE public.qualifiche_associative (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 persona_id uuid NOT NULL REFERENCES public.persone(id) ON DELETE RESTRICT,
 origine text NOT NULL CHECK (origine IN ('delibera','storica_documentata','appello')),
 ammessa_il date,
 evidenza_ref text NOT NULL CHECK (length(btrim(evidenza_ref)) > 0),
 cessata_il date,
 causa_cessazione text CHECK (causa_cessazione IN ('recesso','esclusione','morosita','decesso','rettifica')),
 registrata_il timestamptz NOT NULL DEFAULT now(),
 CHECK (ammessa_il IS NOT NULL OR origine = 'storica_documentata'),
 CHECK ((cessata_il IS NULL) = (causa_cessazione IS NULL)),
 CHECK (cessata_il IS NULL OR ammessa_il IS NULL OR cessata_il >= ammessa_il)
);
CREATE UNIQUE INDEX cda14_qualifica_corrente_uidx ON public.qualifiche_associative(persona_id) WHERE cessata_il IS NULL;
CREATE TABLE public.eventi_qualifica_associativa (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 qualifica_id uuid NOT NULL REFERENCES public.qualifiche_associative(id) ON DELETE RESTRICT,
 tipo text NOT NULL CHECK (tipo IN ('ammissione','riconciliazione_storica','recesso','esclusione','decadenza','decesso','rettifica','appello')),
 data_evento date,
 evidenza_ref text NOT NULL CHECK (length(btrim(evidenza_ref)) > 0),
 registrato_il timestamptz NOT NULL DEFAULT now(),
 CHECK (data_evento IS NOT NULL OR tipo = 'riconciliazione_storica')
);
CREATE INDEX cda14_eventi_qualifica_idx ON public.eventi_qualifica_associativa(qualifica_id,registrato_il,id);
CREATE TABLE public.provenienza_adesioni (
 adesione_id uuid PRIMARY KEY REFERENCES public.adesioni(id) ON DELETE RESTRICT,
 richiesta_id uuid REFERENCES public.richieste(id) ON DELETE RESTRICT,
 qualifica_id uuid REFERENCES public.qualifiche_associative(id) ON DELETE RESTRICT,
 categoria text NOT NULL CHECK (categoria IN ('da_classificare','nuova_online','nuova_manualizzata','rinnovo','storica','collaudo')),
 evidenza_ref text,
 registrata_il timestamptz NOT NULL DEFAULT now(),
 CHECK (categoria <> 'nuova_online' OR richiesta_id IS NOT NULL),
 CHECK (categoria NOT IN ('rinnovo','storica') OR qualifica_id IS NOT NULL),
 CHECK (categoria IN ('da_classificare','collaudo') OR coalesce(length(btrim(evidenza_ref)),0) > 0)
);
CREATE INDEX cda14_provenienza_richiesta_idx ON public.provenienza_adesioni(richiesta_id) WHERE richiesta_id IS NOT NULL;
CREATE INDEX cda14_provenienza_qualifica_idx ON public.provenienza_adesioni(qualifica_id) WHERE qualifica_id IS NOT NULL;
-- No grants/policies for application access until CDA-C/F. Empty and inert.
ALTER TABLE public.qualifiche_associative ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eventi_qualifica_associativa ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provenienza_adesioni ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.qualifiche_associative, public.eventi_qualifica_associativa, public.provenienza_adesioni FROM PUBLIC, anon, authenticated, service_role;
COMMIT;