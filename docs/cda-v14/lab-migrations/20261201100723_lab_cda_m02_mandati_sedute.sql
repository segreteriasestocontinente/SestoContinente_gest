-- DRAFT CDA-A/B only. No changes to legacy cda_componenti or other live tables.
BEGIN;
CREATE TABLE public.cda_mandati (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 persona_id uuid NOT NULL REFERENCES public.persone(id) ON DELETE RESTRICT,
 dal date NOT NULL,
 al date NOT NULL,
 atto_nomina_ref text NOT NULL CHECK (length(btrim(atto_nomina_ref)) > 0),
 cessato_il date,
 causa_cessazione text,
 UNIQUE (id,persona_id),
 UNIQUE (persona_id,dal),
 CHECK (al >= dal),
 CHECK (cessato_il IS NULL OR cessato_il BETWEEN dal AND al),
 CHECK ((cessato_il IS NULL) = (causa_cessazione IS NULL))
);
CREATE INDEX cda14_mandati_periodo_idx ON public.cda_mandati(dal,al);
CREATE TABLE public.cda_cariche (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 persona_id uuid NOT NULL REFERENCES public.persone(id) ON DELETE RESTRICT,
 mandato_id uuid,
 carica text NOT NULL CHECK (carica IN ('presidente','vicepresidente','segretario','tesoriere')),
 dal date NOT NULL,
 al date,
 atto_nomina_ref text NOT NULL CHECK (length(btrim(atto_nomina_ref)) > 0),
 FOREIGN KEY (mandato_id,persona_id) REFERENCES public.cda_mandati(id,persona_id) ON DELETE RESTRICT,
 UNIQUE (persona_id,carica,dal),
 CHECK (al IS NULL OR al >= dal),
 CHECK (carica NOT IN ('presidente','vicepresidente') OR mandato_id IS NOT NULL)
);
CREATE INDEX cda14_cariche_mandato_idx ON public.cda_cariche(mandato_id) WHERE mandato_id IS NOT NULL;
CREATE TABLE public.cda_regole_versioni (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 codice text NOT NULL UNIQUE CHECK (length(btrim(codice)) > 0),
 fonte_ref text NOT NULL CHECK (length(btrim(fonte_ref)) > 0),
 fonte_sha256 text NOT NULL CHECK (fonte_sha256 ~ '^[0-9a-f]{64}$'),
 regole jsonb NOT NULL CHECK (jsonb_typeof(regole) = 'object'),
 registrata_il timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.cda_sedute (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 data_seduta date NOT NULL,
 ora_apertura time,
 ora_chiusura time,
 modalita text NOT NULL CHECK (modalita IN ('presenza','telematica','mista')),
 luogo text,
 periodo_dal date,
 periodo_al date,
 regole_id uuid NOT NULL REFERENCES public.cda_regole_versioni(id) ON DELETE RESTRICT,
 stato text NOT NULL DEFAULT 'preparazione' CHECK (stato IN ('preparazione','convocata','in_corso','conclusa','annullata')),
 numero_progressivo integer CHECK (numero_progressivo > 0),
 anno integer CHECK (anno BETWEEN 1900 AND 9999),
 registrata_il timestamptz NOT NULL DEFAULT now(),
 CHECK ((periodo_dal IS NULL) = (periodo_al IS NULL)),
 CHECK (periodo_dal IS NULL OR periodo_dal <= periodo_al),
 CHECK ((numero_progressivo IS NULL) = (anno IS NULL)),
 UNIQUE (anno,numero_progressivo)
);
CREATE INDEX cda14_sedute_data_idx ON public.cda_sedute(data_seduta,id);
CREATE TABLE public.cda_presenze (
 seduta_id uuid NOT NULL REFERENCES public.cda_sedute(id) ON DELETE RESTRICT,
 persona_id uuid NOT NULL REFERENCES public.persone(id) ON DELETE RESTRICT,
 mandato_id uuid,
 nominativo_snapshot text NOT NULL CHECK (length(btrim(nominativo_snapshot)) > 0),
 cariche_snapshot text[] NOT NULL DEFAULT ARRAY[]::text[],
 presenza text NOT NULL CHECK (presenza IN ('presente','assente','assente_giustificato','invitato')),
 diritto_voto boolean NOT NULL,
 presiede boolean NOT NULL DEFAULT false,
 verbalizza boolean NOT NULL DEFAULT false,
 PRIMARY KEY (seduta_id,persona_id),
 FOREIGN KEY (mandato_id,persona_id) REFERENCES public.cda_mandati(id,persona_id) ON DELETE RESTRICT,
 CHECK (NOT diritto_voto OR mandato_id IS NOT NULL),
 CHECK (presenza <> 'invitato' OR NOT diritto_voto),
 CHECK (NOT presiede OR (presenza = 'presente' AND diritto_voto)),
 CHECK (NOT verbalizza OR presenza = 'presente')
);
CREATE UNIQUE INDEX cda14_presiede_uidx ON public.cda_presenze(seduta_id) WHERE presiede;
CREATE UNIQUE INDEX cda14_verbalizza_uidx ON public.cda_presenze(seduta_id) WHERE verbalizza;
-- CDA-C will validate temporal overlaps, actual composition, presences at each vote,
-- statutory eligibility, immutable snapshots, and authorization. No client access yet.
ALTER TABLE public.cda_mandati ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cda_cariche ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cda_regole_versioni ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cda_sedute ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cda_presenze ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.cda_mandati, public.cda_cariche, public.cda_regole_versioni, public.cda_sedute, public.cda_presenze FROM PUBLIC, anon, authenticated, service_role;
COMMIT;