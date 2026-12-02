-- Candidato CDA beta: conservare tutti i dati e i flussi legacy non classificati.
-- Non contiene modifiche ACL globali né nuovi LOGIN PostgreSQL.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
DO $preflight$ BEGIN
 IF to_regnamespace('cda14_private') IS NOT NULL OR to_regclass('public.qualifiche_associative') IS NOT NULL OR to_regclass('public.cda_sedute') IS NOT NULL THEN RAISE EXCEPTION 'Schema CdA gia presente: interrompere e riconciliare'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='collega_anagrafica_e_approva(uuid,uuid,boolean,text)'::regprocedure AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')='acd12d5855c059050c16805d8f1de6c1e6b1e1014184f971c8e7c65a700135fe') THEN RAISE EXCEPTION 'Funzione collega_anagrafica_e_approva cambiata: interrompere per non sovrascrivere modifiche concorrenti'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='finalizza_verbale_cda(uuid,text)'::regprocedure AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')='1018f06a2139c93a0ba9bfba350ee70bfaec4309b6833cc3646a9441481cbf4c') THEN RAISE EXCEPTION 'Funzione finalizza_verbale_cda cambiata: interrompere per non sovrascrivere modifiche concorrenti'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='prepara_verbale_cda(uuid,uuid[])'::regprocedure AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')='ee1356101e99e78250c8cf5b4a5d696e6f0511c6a9b14b892f200b8ac7bb168d') THEN RAISE EXCEPTION 'Funzione prepara_verbale_cda cambiata: interrompere per non sovrascrivere modifiche concorrenti'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='sostituisci_verbale(uuid,text,uuid)'::regprocedure AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')='9555528048a94f4fb8750da423c0213dc4c6470e7179bd63371f288492bd4557') THEN RAISE EXCEPTION 'Funzione sostituisci_verbale cambiata: interrompere per non sovrascrivere modifiche concorrenti'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='valuta_domanda(uuid,text,text,text,boolean)'::regprocedure AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')='07d324b87d01fa38f7db1d7a163a26464024aa906fb0fec5682741d64b7479fc') THEN RAISE EXCEPTION 'Funzione valuta_domanda cambiata: interrompere per non sovrascrivere modifiche concorrenti'; END IF;
END $preflight$;
-- 20261201100721 lab_cda_m01_qualifiche
-- DRAFT CDA-A/B only. No data migration. Not approved for production.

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

-- 20261201100723 lab_cda_m02_mandati_sedute
-- DRAFT CDA-A/B only. No changes to legacy cda_componenti or other live tables.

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

-- 20261201110545 lab_cda_m03_motore_deliberativo
CREATE SCHEMA cda14_private;
REVOKE ALL ON SCHEMA cda14_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE public.cda_assetti_seduta (
 seduta_id uuid PRIMARY KEY REFERENCES public.cda_sedute(id) ON DELETE RESTRICT,
 eletti integer NOT NULL CHECK(eletti IN (3,5,7)),
 verifica_ref text NOT NULL CHECK(length(btrim(verifica_ref))>0),
 ordinaria_autorizzata boolean NOT NULL CHECK(ordinaria_autorizzata)
);
CREATE TABLE public.cda_deliberazioni (
 id uuid PRIMARY KEY,
 seduta_id uuid NOT NULL REFERENCES public.cda_sedute(id) ON DELETE RESTRICT,
 data_delibera date NOT NULL,
 regole_id uuid NOT NULL REFERENCES public.cda_regole_versioni(id) ON DELETE RESTRICT,
 in_carica integer NOT NULL CHECK(in_carica BETWEEN 2 AND 7),
 presenti integer NOT NULL CHECK(presenti>in_carica/2 AND presenti<=in_carica),
 assetto_snapshot jsonb NOT NULL,
 presenze_snapshot jsonb NOT NULL,
 payload jsonb NOT NULL,
 registrata_il timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,seduta_id)
);
CREATE TABLE public.cda_esiti_domande (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 delibera_id uuid NOT NULL,
 seduta_id uuid NOT NULL,
 adesione_id uuid NOT NULL REFERENCES public.adesioni(id) ON DELETE RESTRICT,
 richiesta_id uuid REFERENCES public.richieste(id) ON DELETE RESTRICT,
 persona_id uuid NOT NULL REFERENCES public.persone(id) ON DELETE RESTRICT,
 esito text NOT NULL CHECK(esito IN ('ammessa','respinta','rinviata')),
 motivazione text,
 voti jsonb NOT NULL CHECK(jsonb_typeof(voti)='object'),
 favorevoli integer NOT NULL CHECK(favorevoli>=0),
 contrari integer NOT NULL CHECK(contrari>=0),
 astenuti integer NOT NULL CHECK(astenuti>=0),
 qualifica_id uuid UNIQUE REFERENCES public.qualifiche_associative(id) ON DELETE RESTRICT,
 FOREIGN KEY(delibera_id,seduta_id) REFERENCES public.cda_deliberazioni(id,seduta_id) ON DELETE RESTRICT,
 UNIQUE(seduta_id,adesione_id),
 CHECK(esito<>'respinta' OR coalesce(length(btrim(motivazione)),0)>0),
 CHECK((esito='ammessa')=(qualifica_id IS NOT NULL))
);
CREATE UNIQUE INDEX cda14_esito_definitivo_adesione ON public.cda_esiti_domande(adesione_id) WHERE esito IN ('ammessa','respinta');
CREATE UNIQUE INDEX cda14_esito_definitivo_richiesta ON public.cda_esiti_domande(richiesta_id) WHERE richiesta_id IS NOT NULL AND esito IN ('ammessa','respinta');
CREATE INDEX cda14_esiti_persona ON public.cda_esiti_domande(persona_id);
ALTER TABLE public.cda_assetti_seduta ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cda_deliberazioni ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cda_esiti_domande ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cda_assetti_seduta,public.cda_deliberazioni,public.cda_esiti_domande FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION cda14_private.registra_delibera(p_operazione uuid,p_seduta uuid,p_esiti jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE s public.cda_sedute%ROWTYPE; a public.cda_assetti_seduta%ROWTYPE; d public.cda_deliberazioni%ROWTYPE;
 x jsonb; pr public.provenienza_adesioni%ROWTYPE; ad public.adesioni%ROWTYPE; rq public.richieste%ROWTYPE;
 v_id uuid; v_q uuid; v_esito text; v_motivo text; v_voti jsonb; v_attivi uuid[]; v_presenti uuid[];
 v_presiede uuid; v_verbalizza uuid; v_presidente uuid; n integer; np integer; nf integer; nc integer; na integer; v_count integer; v_snapshot jsonb;
BEGIN
 IF p_operazione IS NULL OR p_seduta IS NULL OR p_esiti IS NULL OR jsonb_typeof(p_esiti)<>'array' THEN RAISE EXCEPTION 'Parametri CDA non validi'; END IF;
 IF jsonb_array_length(p_esiti) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Da 1 a 100 esiti'; END IF;
 -- Lock legacy first, then serialize the laboratory motor and freeze its inputs.
 PERFORM public.blocco_tess_p321();
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 SELECT * INTO d FROM public.cda_deliberazioni WHERE id=p_operazione;
 IF FOUND THEN
  IF d.seduta_id=p_seduta AND d.payload=p_esiti THEN RETURN d.id; END IF;
  RAISE EXCEPTION 'Chiave di operazione riutilizzata con contenuto diverso';
 END IF;
 LOCK TABLE public.cda_mandati,public.cda_cariche,public.cda_presenze,public.cda_regole_versioni,public.cda_assetti_seduta IN SHARE MODE;
 SELECT * INTO STRICT s FROM public.cda_sedute WHERE id=p_seduta FOR UPDATE;
 IF s.stato<>'in_corso' OR s.data_seduta>(now() AT TIME ZONE 'Europe/Rome')::date THEN RAISE EXCEPTION 'Seduta non deliberabile'; END IF;
 SELECT * INTO STRICT a FROM public.cda_assetti_seduta WHERE seduta_id=s.id;
 IF NOT EXISTS(SELECT 1 FROM public.cda_regole_versioni WHERE id=s.regole_id AND codice='STATUTO-2024-04-16') THEN RAISE EXCEPTION 'Versione statutaria non supportata'; END IF;
 SELECT array_agg(DISTINCT persona_id ORDER BY persona_id),count(*) INTO v_attivi,v_count
 FROM public.cda_mandati WHERE dal<=s.data_seduta AND al>=s.data_seduta AND (cessato_il IS NULL OR cessato_il>s.data_seduta);
 n:=coalesce(cardinality(v_attivi),0);
 IF v_count<>n OR n>a.eletti OR n<a.eletti/2+1 THEN RAISE EXCEPTION 'Mandati sovrapposti o Consiglio non deliberante'; END IF;
 -- Exactly one presence row per currently serving councillor, even if absent.
 IF EXISTS(SELECT 1 FROM unnest(v_attivi) t(id) WHERE NOT EXISTS(SELECT 1 FROM public.cda_presenze p WHERE p.seduta_id=s.id AND p.persona_id=t.id AND p.diritto_voto)) THEN RAISE EXCEPTION 'Presenze incomplete'; END IF;
 IF EXISTS(SELECT 1 FROM public.cda_presenze p WHERE p.seduta_id=s.id AND p.diritto_voto AND NOT EXISTS(SELECT 1 FROM public.cda_mandati m WHERE m.id=p.mandato_id AND m.persona_id=p.persona_id AND m.dal<=s.data_seduta AND m.al>=s.data_seduta AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta))) THEN RAISE EXCEPTION 'Mandato non valido alla seduta'; END IF;
 SELECT array_agg(persona_id ORDER BY persona_id) INTO v_presenti FROM public.cda_presenze WHERE seduta_id=s.id AND diritto_voto AND presenza='presente';
 np:=coalesce(cardinality(v_presenti),0);
 IF np<n/2+1 THEN RAISE EXCEPTION 'Quorum costitutivo insufficiente'; END IF;
 SELECT persona_id INTO STRICT v_presiede FROM public.cda_presenze WHERE seduta_id=s.id AND presiede;
 SELECT persona_id INTO STRICT v_verbalizza FROM public.cda_presenze WHERE seduta_id=s.id AND verbalizza;
 SELECT c.persona_id INTO STRICT v_presidente FROM public.cda_cariche c JOIN public.cda_mandati m ON m.id=c.mandato_id WHERE c.carica='presidente' AND c.dal<=s.data_seduta AND (c.al IS NULL OR c.al>=s.data_seduta) AND m.persona_id=ANY(v_attivi) AND m.dal<=s.data_seduta AND m.al>=s.data_seduta AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta);
 IF v_presiede<>v_presidente AND (v_presidente=ANY(v_presenti) OR NOT EXISTS(SELECT 1 FROM public.cda_cariche c JOIN public.cda_mandati m ON m.id=c.mandato_id WHERE c.carica='vicepresidente' AND c.persona_id=v_presiede AND c.dal<=s.data_seduta AND (c.al IS NULL OR c.al>=s.data_seduta) AND m.dal<=s.data_seduta AND m.al>=s.data_seduta AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta))) THEN RAISE EXCEPTION 'Presidenza non verificata'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cda_cariche c WHERE c.carica='segretario' AND c.persona_id=v_verbalizza AND c.dal<=s.data_seduta AND (c.al IS NULL OR c.al>=s.data_seduta)) THEN RAISE EXCEPTION 'Segretario o sostituzione da verificare'; END IF;
 SELECT jsonb_agg(to_jsonb(p) ORDER BY persona_id) INTO v_snapshot FROM public.cda_presenze p WHERE seduta_id=s.id;
 INSERT INTO public.cda_deliberazioni(id,seduta_id,data_delibera,regole_id,in_carica,presenti,assetto_snapshot,presenze_snapshot,payload)
 VALUES(p_operazione,s.id,s.data_seduta,s.regole_id,n,np,to_jsonb(a),v_snapshot,p_esiti);
 FOR x IN SELECT value FROM jsonb_array_elements(p_esiti) LOOP
  IF jsonb_typeof(x)<>'object' OR NOT (x ?& ARRAY['adesione_id','esito','voti']) THEN RAISE EXCEPTION 'Esito incompleto'; END IF;
  v_id:=(x->>'adesione_id')::uuid; v_esito:=x->>'esito'; v_motivo:=nullif(btrim(x->>'motivazione'),''); v_voti:=x->'voti'; v_q:=NULL;
  IF v_esito IS NULL OR v_esito NOT IN ('ammessa','respinta','rinviata') OR jsonb_typeof(v_voti) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Esito o voti non validi'; END IF;
  IF v_esito='respinta' AND v_motivo IS NULL THEN RAISE EXCEPTION 'Rigetto da motivare'; END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(v_voti))<>np OR EXISTS(SELECT 1 FROM unnest(v_presenti) t(id) WHERE NOT (v_voti ? t.id::text)) OR EXISTS(SELECT 1 FROM jsonb_each_text(v_voti) t WHERE value IS NULL OR value NOT IN ('favorevole','contrario','astenuto')) THEN RAISE EXCEPTION 'Voti non corrispondenti ai presenti'; END IF;
  SELECT count(*) FILTER(WHERE value='favorevole'),count(*) FILTER(WHERE value='contrario'),count(*) FILTER(WHERE value='astenuto') INTO nf,nc,na FROM jsonb_each_text(v_voti);
  -- Votes refer to the explicitly selected motion: admission, rejection or postponement.
  IF nf<np/2+1 THEN RAISE EXCEPTION 'Maggioranza deliberativa insufficiente'; END IF;
  SELECT * INTO STRICT ad FROM public.adesioni WHERE id=v_id FOR UPDATE;
  SELECT * INTO STRICT pr FROM public.provenienza_adesioni WHERE adesione_id=v_id FOR UPDATE;
  PERFORM 1 FROM public.persone WHERE id=ad.persona_id FOR UPDATE;
  IF ad.stato<>'da_perfezionare' OR ad.verbale_cda_id IS NOT NULL OR pr.categoria NOT IN ('nuova_online','nuova_manualizzata') OR pr.qualifica_id IS NOT NULL THEN RAISE EXCEPTION 'Pratica non deliberabile'; END IF;
  IF pr.richiesta_id IS NOT NULL THEN
   SELECT * INTO STRICT rq FROM public.richieste WHERE id=pr.richiesta_id FOR UPDATE;
   IF rq.persona_id IS DISTINCT FROM ad.persona_id OR rq.stato<>'approvata' OR coalesce(rq.versione_statuto,'') LIKE 'TEST-COLLAUDO-%' OR coalesce(rq.versione_privacy,'') LIKE 'TEST-COLLAUDO-%' OR coalesce(rq.immagini_versione,'') LIKE 'TEST-COLLAUDO-%' THEN RAISE EXCEPTION 'Richiesta incoerente o di collaudo'; END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM public.qualifiche_associative q WHERE q.persona_id=ad.persona_id AND (q.cessata_il IS NULL OR q.cessata_il>=s.data_seduta)) OR EXISTS(SELECT 1 FROM public.adesioni old WHERE old.persona_id=ad.persona_id AND old.id<>ad.id AND old.stato IN ('attiva','sospesa')) THEN RAISE EXCEPTION 'Posizione associativa preesistente da riconciliare'; END IF;
  IF EXISTS(SELECT 1 FROM public.cda_esiti_domande e WHERE (e.adesione_id=ad.id OR (pr.richiesta_id IS NOT NULL AND e.richiesta_id=pr.richiesta_id)) AND (e.esito IN ('ammessa','respinta') OR e.seduta_id=s.id)) THEN RAISE EXCEPTION 'Domanda già deliberata'; END IF;
  IF v_esito='ammessa' THEN
   INSERT INTO public.qualifiche_associative(persona_id,origine,ammessa_il,evidenza_ref) VALUES(ad.persona_id,'delibera',s.data_seduta,'CDA:'||p_operazione::text) RETURNING id INTO v_q;
   INSERT INTO public.eventi_qualifica_associativa(qualifica_id,tipo,data_evento,evidenza_ref) VALUES(v_q,'ammissione',s.data_seduta,'CDA:'||p_operazione::text);
   UPDATE public.provenienza_adesioni SET qualifica_id=v_q WHERE adesione_id=ad.id;
  END IF;
  INSERT INTO public.cda_esiti_domande(delibera_id,seduta_id,adesione_id,richiesta_id,persona_id,esito,motivazione,voti,favorevoli,contrari,astenuti,qualifica_id) VALUES(p_operazione,s.id,ad.id,pr.richiesta_id,ad.persona_id,v_esito,v_motivo,v_voti,nf,nc,na,v_q);
 END LOOP;
 RETURN p_operazione;
END $f$;
REVOKE ALL ON FUNCTION cda14_private.registra_delibera(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- 20261201110717 lab_cda_m03_snapshot_e_unicita_persona
ALTER TABLE public.cda_deliberazioni ADD COLUMN regole_snapshot jsonb NOT NULL,ADD COLUMN mandati_snapshot jsonb NOT NULL,ADD COLUMN cariche_snapshot jsonb NOT NULL;
CREATE UNIQUE INDEX cda14_esiti_persona_seduta ON public.cda_esiti_domande(seduta_id,persona_id);
CREATE OR REPLACE FUNCTION cda14_private.registra_delibera(p_operazione uuid, p_seduta uuid, p_esiti jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE s public.cda_sedute%ROWTYPE; a public.cda_assetti_seduta%ROWTYPE; d public.cda_deliberazioni%ROWTYPE;
 x jsonb; pr public.provenienza_adesioni%ROWTYPE; ad public.adesioni%ROWTYPE; rq public.richieste%ROWTYPE;
 v_id uuid; v_q uuid; v_esito text; v_motivo text; v_voti jsonb; v_attivi uuid[]; v_presenti uuid[];
 v_presiede uuid; v_verbalizza uuid; v_presidente uuid; n integer; np integer; nf integer; nc integer; na integer; v_count integer; v_snapshot jsonb; v_regole jsonb; v_mandati jsonb; v_cariche jsonb;
BEGIN
 IF p_operazione IS NULL OR p_seduta IS NULL OR p_esiti IS NULL OR jsonb_typeof(p_esiti)<>'array' THEN RAISE EXCEPTION 'Parametri CDA non validi'; END IF;
 IF jsonb_array_length(p_esiti) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Da 1 a 100 esiti'; END IF;
 -- Lock legacy first, then serialize the laboratory motor and freeze its inputs.
 PERFORM public.blocco_tess_p321();
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 SELECT * INTO d FROM public.cda_deliberazioni WHERE id=p_operazione;
 IF FOUND THEN
  IF d.seduta_id=p_seduta AND d.payload=p_esiti THEN RETURN d.id; END IF;
  RAISE EXCEPTION 'Chiave di operazione riutilizzata con contenuto diverso';
 END IF;
 LOCK TABLE public.cda_mandati,public.cda_cariche,public.cda_presenze,public.cda_regole_versioni,public.cda_assetti_seduta IN SHARE MODE;
 SELECT * INTO STRICT s FROM public.cda_sedute WHERE id=p_seduta FOR UPDATE;
 IF s.stato<>'in_corso' OR s.data_seduta>(now() AT TIME ZONE 'Europe/Rome')::date THEN RAISE EXCEPTION 'Seduta non deliberabile'; END IF;
 SELECT * INTO STRICT a FROM public.cda_assetti_seduta WHERE seduta_id=s.id;
 IF NOT EXISTS(SELECT 1 FROM public.cda_regole_versioni WHERE id=s.regole_id AND codice='STATUTO-2024-04-16') THEN RAISE EXCEPTION 'Versione statutaria non supportata'; END IF;
 SELECT array_agg(DISTINCT persona_id ORDER BY persona_id),count(*) INTO v_attivi,v_count
 FROM public.cda_mandati WHERE dal<=s.data_seduta AND al>=s.data_seduta AND (cessato_il IS NULL OR cessato_il>s.data_seduta);
 n:=coalesce(cardinality(v_attivi),0);
 IF v_count<>n OR n>a.eletti OR n<a.eletti/2+1 THEN RAISE EXCEPTION 'Mandati sovrapposti o Consiglio non deliberante'; END IF;
 -- Exactly one presence row per currently serving councillor, even if absent.
 IF EXISTS(SELECT 1 FROM unnest(v_attivi) t(id) WHERE NOT EXISTS(SELECT 1 FROM public.cda_presenze p WHERE p.seduta_id=s.id AND p.persona_id=t.id AND p.diritto_voto)) THEN RAISE EXCEPTION 'Presenze incomplete'; END IF;
 IF EXISTS(SELECT 1 FROM public.cda_presenze p WHERE p.seduta_id=s.id AND p.diritto_voto AND NOT EXISTS(SELECT 1 FROM public.cda_mandati m WHERE m.id=p.mandato_id AND m.persona_id=p.persona_id AND m.dal<=s.data_seduta AND m.al>=s.data_seduta AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta))) THEN RAISE EXCEPTION 'Mandato non valido alla seduta'; END IF;
 SELECT array_agg(persona_id ORDER BY persona_id) INTO v_presenti FROM public.cda_presenze WHERE seduta_id=s.id AND diritto_voto AND presenza='presente';
 np:=coalesce(cardinality(v_presenti),0);
 IF np<n/2+1 THEN RAISE EXCEPTION 'Quorum costitutivo insufficiente'; END IF;
 SELECT persona_id INTO STRICT v_presiede FROM public.cda_presenze WHERE seduta_id=s.id AND presiede;
 SELECT persona_id INTO STRICT v_verbalizza FROM public.cda_presenze WHERE seduta_id=s.id AND verbalizza;
 SELECT c.persona_id INTO STRICT v_presidente FROM public.cda_cariche c JOIN public.cda_mandati m ON m.id=c.mandato_id WHERE c.carica='presidente' AND c.dal<=s.data_seduta AND (c.al IS NULL OR c.al>=s.data_seduta) AND m.persona_id=ANY(v_attivi) AND m.dal<=s.data_seduta AND m.al>=s.data_seduta AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta);
 IF v_presiede<>v_presidente AND (v_presidente=ANY(v_presenti) OR NOT EXISTS(SELECT 1 FROM public.cda_cariche c JOIN public.cda_mandati m ON m.id=c.mandato_id WHERE c.carica='vicepresidente' AND c.persona_id=v_presiede AND c.dal<=s.data_seduta AND (c.al IS NULL OR c.al>=s.data_seduta) AND m.dal<=s.data_seduta AND m.al>=s.data_seduta AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta))) THEN RAISE EXCEPTION 'Presidenza non verificata'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cda_cariche c WHERE c.carica='segretario' AND c.persona_id=v_verbalizza AND c.dal<=s.data_seduta AND (c.al IS NULL OR c.al>=s.data_seduta)) THEN RAISE EXCEPTION 'Segretario o sostituzione da verificare'; END IF;
 SELECT jsonb_agg(to_jsonb(p) ORDER BY persona_id) INTO v_snapshot FROM public.cda_presenze p WHERE seduta_id=s.id;
 SELECT to_jsonb(rv) INTO STRICT v_regole FROM public.cda_regole_versioni rv WHERE id=s.regole_id;
 SELECT jsonb_agg(to_jsonb(m) ORDER BY persona_id,id) INTO v_mandati FROM public.cda_mandati m WHERE dal<=s.data_seduta AND al>=s.data_seduta AND (cessato_il IS NULL OR cessato_il>s.data_seduta);
 SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY persona_id,id),'[]'::jsonb) INTO v_cariche FROM public.cda_cariche c WHERE dal<=s.data_seduta AND (al IS NULL OR al>=s.data_seduta);
 IF EXISTS(SELECT 1 FROM public.cda_deliberazioni x WHERE x.seduta_id=s.id AND (x.regole_id<>s.regole_id OR x.data_delibera<>s.data_seduta OR x.regole_snapshot IS DISTINCT FROM v_regole OR x.mandati_snapshot IS DISTINCT FROM v_mandati OR x.cariche_snapshot IS DISTINCT FROM v_cariche OR x.assetto_snapshot IS DISTINCT FROM to_jsonb(a))) THEN RAISE EXCEPTION 'Assetto o regole modificati dopo la prima delibera'; END IF;
 INSERT INTO public.cda_deliberazioni(id,seduta_id,data_delibera,regole_id,in_carica,presenti,assetto_snapshot,presenze_snapshot,payload,regole_snapshot,mandati_snapshot,cariche_snapshot)
 VALUES(p_operazione,s.id,s.data_seduta,s.regole_id,n,np,to_jsonb(a),v_snapshot,p_esiti,v_regole,v_mandati,v_cariche);
 FOR x IN SELECT value FROM jsonb_array_elements(p_esiti) LOOP
  IF jsonb_typeof(x)<>'object' OR NOT (x ?& ARRAY['adesione_id','esito','voti']) THEN RAISE EXCEPTION 'Esito incompleto'; END IF;
  v_id:=(x->>'adesione_id')::uuid; v_esito:=x->>'esito'; v_motivo:=nullif(btrim(x->>'motivazione'),''); v_voti:=x->'voti'; v_q:=NULL;
  IF v_esito IS NULL OR v_esito NOT IN ('ammessa','respinta','rinviata') OR jsonb_typeof(v_voti) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Esito o voti non validi'; END IF;
  IF v_esito='respinta' AND v_motivo IS NULL THEN RAISE EXCEPTION 'Rigetto da motivare'; END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(v_voti))<>np OR EXISTS(SELECT 1 FROM unnest(v_presenti) t(id) WHERE NOT (v_voti ? t.id::text)) OR EXISTS(SELECT 1 FROM jsonb_each_text(v_voti) t WHERE value IS NULL OR value NOT IN ('favorevole','contrario','astenuto')) THEN RAISE EXCEPTION 'Voti non corrispondenti ai presenti'; END IF;
  SELECT count(*) FILTER(WHERE value='favorevole'),count(*) FILTER(WHERE value='contrario'),count(*) FILTER(WHERE value='astenuto') INTO nf,nc,na FROM jsonb_each_text(v_voti);
  -- Votes refer to the explicitly selected motion: admission, rejection or postponement.
  IF nf<np/2+1 THEN RAISE EXCEPTION 'Maggioranza deliberativa insufficiente'; END IF;
  SELECT * INTO STRICT ad FROM public.adesioni WHERE id=v_id FOR UPDATE;
  SELECT * INTO STRICT pr FROM public.provenienza_adesioni WHERE adesione_id=v_id FOR UPDATE;
  PERFORM 1 FROM public.persone WHERE id=ad.persona_id FOR UPDATE;
  IF ad.stato<>'da_perfezionare' OR ad.verbale_cda_id IS NOT NULL OR pr.categoria NOT IN ('nuova_online','nuova_manualizzata') OR pr.qualifica_id IS NOT NULL THEN RAISE EXCEPTION 'Pratica non deliberabile'; END IF;
  IF pr.richiesta_id IS NOT NULL THEN
   SELECT * INTO STRICT rq FROM public.richieste WHERE id=pr.richiesta_id FOR UPDATE;
   IF rq.persona_id IS DISTINCT FROM ad.persona_id OR rq.stato<>'approvata' OR coalesce(rq.versione_statuto,'') LIKE 'TEST-COLLAUDO-%' OR coalesce(rq.versione_privacy,'') LIKE 'TEST-COLLAUDO-%' OR coalesce(rq.immagini_versione,'') LIKE 'TEST-COLLAUDO-%' THEN RAISE EXCEPTION 'Richiesta incoerente o di collaudo'; END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM public.qualifiche_associative q WHERE q.persona_id=ad.persona_id AND (q.cessata_il IS NULL OR q.cessata_il>=s.data_seduta)) OR EXISTS(SELECT 1 FROM public.adesioni old WHERE old.persona_id=ad.persona_id AND old.id<>ad.id AND old.stato IN ('attiva','sospesa')) THEN RAISE EXCEPTION 'Posizione associativa preesistente da riconciliare'; END IF;
  IF EXISTS(SELECT 1 FROM public.cda_esiti_domande e WHERE (e.adesione_id=ad.id OR (pr.richiesta_id IS NOT NULL AND e.richiesta_id=pr.richiesta_id)) AND (e.esito IN ('ammessa','respinta') OR e.seduta_id=s.id)) THEN RAISE EXCEPTION 'Domanda già deliberata'; END IF;
  IF v_esito='ammessa' THEN
   INSERT INTO public.qualifiche_associative(persona_id,origine,ammessa_il,evidenza_ref) VALUES(ad.persona_id,'delibera',s.data_seduta,'CDA:'||p_operazione::text) RETURNING id INTO v_q;
   INSERT INTO public.eventi_qualifica_associativa(qualifica_id,tipo,data_evento,evidenza_ref) VALUES(v_q,'ammissione',s.data_seduta,'CDA:'||p_operazione::text);
   UPDATE public.provenienza_adesioni SET qualifica_id=v_q WHERE adesione_id=ad.id;
  END IF;
  INSERT INTO public.cda_esiti_domande(delibera_id,seduta_id,adesione_id,richiesta_id,persona_id,esito,motivazione,voti,favorevoli,contrari,astenuti,qualifica_id) VALUES(p_operazione,s.id,ad.id,pr.richiesta_id,ad.persona_id,v_esito,v_motivo,v_voti,nf,nc,na,v_q);
 END LOOP;
 RETURN p_operazione;
END $function$
;
REVOKE ALL ON FUNCTION cda14_private.registra_delibera(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE VIEW cda14_private.libro_associati AS SELECT q.id AS qualifica_id,q.persona_id,q.ammessa_il,q.cessata_il,q.origine,q.evidenza_ref FROM public.qualifiche_associative q;
ALTER VIEW cda14_private.libro_associati SET (security_invoker=true);
REVOKE ALL ON cda14_private.libro_associati FROM PUBLIC,anon,authenticated,service_role;

-- 20261201110935 lab_cda_m03_data_presentazione
ALTER TABLE public.provenienza_adesioni ADD COLUMN presentata_il date;
ALTER TABLE public.cda_esiti_domande ADD COLUMN presentata_il date NOT NULL;
CREATE OR REPLACE FUNCTION cda14_private.registra_delibera(p_operazione uuid, p_seduta uuid, p_esiti jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE s public.cda_sedute%ROWTYPE; a public.cda_assetti_seduta%ROWTYPE; d public.cda_deliberazioni%ROWTYPE;
 x jsonb; pr public.provenienza_adesioni%ROWTYPE; ad public.adesioni%ROWTYPE; rq public.richieste%ROWTYPE;
 v_id uuid; v_q uuid; v_esito text; v_motivo text; v_voti jsonb; v_attivi uuid[]; v_presenti uuid[];
 v_presiede uuid; v_verbalizza uuid; v_presidente uuid; n integer; np integer; nf integer; nc integer; na integer; v_count integer; v_snapshot jsonb; v_regole jsonb; v_mandati jsonb; v_cariche jsonb; v_domanda_il date;
BEGIN
 IF p_operazione IS NULL OR p_seduta IS NULL OR p_esiti IS NULL OR jsonb_typeof(p_esiti)<>'array' THEN RAISE EXCEPTION 'Parametri CDA non validi'; END IF;
 IF jsonb_array_length(p_esiti) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Da 1 a 100 esiti'; END IF;
 -- Lock legacy first, then serialize the laboratory motor and freeze its inputs.
 PERFORM public.blocco_tess_p321();
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 SELECT * INTO d FROM public.cda_deliberazioni WHERE id=p_operazione;
 IF FOUND THEN
  IF d.seduta_id=p_seduta AND d.payload=p_esiti THEN RETURN d.id; END IF;
  RAISE EXCEPTION 'Chiave di operazione riutilizzata con contenuto diverso';
 END IF;
 LOCK TABLE public.cda_mandati,public.cda_cariche,public.cda_presenze,public.cda_regole_versioni,public.cda_assetti_seduta IN SHARE MODE;
 SELECT * INTO STRICT s FROM public.cda_sedute WHERE id=p_seduta FOR UPDATE;
 IF s.stato<>'in_corso' OR s.data_seduta<DATE '2024-04-16' OR s.data_seduta>(now() AT TIME ZONE 'Europe/Rome')::date THEN RAISE EXCEPTION 'Seduta non deliberabile'; END IF;
 SELECT * INTO STRICT a FROM public.cda_assetti_seduta WHERE seduta_id=s.id;
 IF NOT EXISTS(SELECT 1 FROM public.cda_regole_versioni WHERE id=s.regole_id AND codice='STATUTO-2024-04-16') THEN RAISE EXCEPTION 'Versione statutaria non supportata'; END IF;
 SELECT array_agg(DISTINCT persona_id ORDER BY persona_id),count(*) INTO v_attivi,v_count
 FROM public.cda_mandati WHERE dal<=s.data_seduta AND al>=s.data_seduta AND (cessato_il IS NULL OR cessato_il>s.data_seduta);
 n:=coalesce(cardinality(v_attivi),0);
 IF v_count<>n OR n>a.eletti OR n<a.eletti/2+1 THEN RAISE EXCEPTION 'Mandati sovrapposti o Consiglio non deliberante'; END IF;
 -- Exactly one presence row per currently serving councillor, even if absent.
 IF EXISTS(SELECT 1 FROM unnest(v_attivi) t(id) WHERE NOT EXISTS(SELECT 1 FROM public.cda_presenze p WHERE p.seduta_id=s.id AND p.persona_id=t.id AND p.diritto_voto)) THEN RAISE EXCEPTION 'Presenze incomplete'; END IF;
 IF EXISTS(SELECT 1 FROM public.cda_presenze p WHERE p.seduta_id=s.id AND p.diritto_voto AND NOT EXISTS(SELECT 1 FROM public.cda_mandati m WHERE m.id=p.mandato_id AND m.persona_id=p.persona_id AND m.dal<=s.data_seduta AND m.al>=s.data_seduta AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta))) THEN RAISE EXCEPTION 'Mandato non valido alla seduta'; END IF;
 SELECT array_agg(persona_id ORDER BY persona_id) INTO v_presenti FROM public.cda_presenze WHERE seduta_id=s.id AND diritto_voto AND presenza='presente';
 np:=coalesce(cardinality(v_presenti),0);
 IF np<n/2+1 THEN RAISE EXCEPTION 'Quorum costitutivo insufficiente'; END IF;
 SELECT persona_id INTO STRICT v_presiede FROM public.cda_presenze WHERE seduta_id=s.id AND presiede;
 SELECT persona_id INTO STRICT v_verbalizza FROM public.cda_presenze WHERE seduta_id=s.id AND verbalizza;
 SELECT c.persona_id INTO STRICT v_presidente FROM public.cda_cariche c JOIN public.cda_mandati m ON m.id=c.mandato_id WHERE c.carica='presidente' AND c.dal<=s.data_seduta AND (c.al IS NULL OR c.al>=s.data_seduta) AND m.persona_id=ANY(v_attivi) AND m.dal<=s.data_seduta AND m.al>=s.data_seduta AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta);
 IF v_presiede<>v_presidente AND (v_presidente=ANY(v_presenti) OR NOT EXISTS(SELECT 1 FROM public.cda_cariche c JOIN public.cda_mandati m ON m.id=c.mandato_id WHERE c.carica='vicepresidente' AND c.persona_id=v_presiede AND c.dal<=s.data_seduta AND (c.al IS NULL OR c.al>=s.data_seduta) AND m.dal<=s.data_seduta AND m.al>=s.data_seduta AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta))) THEN RAISE EXCEPTION 'Presidenza non verificata'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cda_cariche c WHERE c.carica='segretario' AND c.persona_id=v_verbalizza AND c.dal<=s.data_seduta AND (c.al IS NULL OR c.al>=s.data_seduta)) THEN RAISE EXCEPTION 'Segretario o sostituzione da verificare'; END IF;
 SELECT jsonb_agg(to_jsonb(p) ORDER BY persona_id) INTO v_snapshot FROM public.cda_presenze p WHERE seduta_id=s.id;
 SELECT to_jsonb(rv) INTO STRICT v_regole FROM public.cda_regole_versioni rv WHERE id=s.regole_id;
 SELECT jsonb_agg(to_jsonb(m) ORDER BY persona_id,id) INTO v_mandati FROM public.cda_mandati m WHERE dal<=s.data_seduta AND al>=s.data_seduta AND (cessato_il IS NULL OR cessato_il>s.data_seduta);
 SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY persona_id,id),'[]'::jsonb) INTO v_cariche FROM public.cda_cariche c WHERE dal<=s.data_seduta AND (al IS NULL OR al>=s.data_seduta);
 IF EXISTS(SELECT 1 FROM public.cda_deliberazioni x WHERE x.seduta_id=s.id AND (x.regole_id<>s.regole_id OR x.data_delibera<>s.data_seduta OR x.regole_snapshot IS DISTINCT FROM v_regole OR x.mandati_snapshot IS DISTINCT FROM v_mandati OR x.cariche_snapshot IS DISTINCT FROM v_cariche OR x.assetto_snapshot IS DISTINCT FROM to_jsonb(a))) THEN RAISE EXCEPTION 'Assetto o regole modificati dopo la prima delibera'; END IF;
 INSERT INTO public.cda_deliberazioni(id,seduta_id,data_delibera,regole_id,in_carica,presenti,assetto_snapshot,presenze_snapshot,payload,regole_snapshot,mandati_snapshot,cariche_snapshot)
 VALUES(p_operazione,s.id,s.data_seduta,s.regole_id,n,np,to_jsonb(a),v_snapshot,p_esiti,v_regole,v_mandati,v_cariche);
 FOR x IN SELECT value FROM jsonb_array_elements(p_esiti) LOOP
  IF jsonb_typeof(x)<>'object' OR NOT (x ?& ARRAY['adesione_id','esito','voti']) THEN RAISE EXCEPTION 'Esito incompleto'; END IF;
  v_id:=(x->>'adesione_id')::uuid; v_esito:=x->>'esito'; v_motivo:=nullif(btrim(x->>'motivazione'),''); v_voti:=x->'voti'; v_q:=NULL;
  IF v_esito IS NULL OR v_esito NOT IN ('ammessa','respinta','rinviata') OR jsonb_typeof(v_voti) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Esito o voti non validi'; END IF;
  IF v_esito='respinta' AND v_motivo IS NULL THEN RAISE EXCEPTION 'Rigetto da motivare'; END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(v_voti))<>np OR EXISTS(SELECT 1 FROM unnest(v_presenti) t(id) WHERE NOT (v_voti ? t.id::text)) OR EXISTS(SELECT 1 FROM jsonb_each_text(v_voti) t WHERE value IS NULL OR value NOT IN ('favorevole','contrario','astenuto')) THEN RAISE EXCEPTION 'Voti non corrispondenti ai presenti'; END IF;
  SELECT count(*) FILTER(WHERE value='favorevole'),count(*) FILTER(WHERE value='contrario'),count(*) FILTER(WHERE value='astenuto') INTO nf,nc,na FROM jsonb_each_text(v_voti);
  -- Votes refer to the explicitly selected motion: admission, rejection or postponement.
  IF nf<np/2+1 THEN RAISE EXCEPTION 'Maggioranza deliberativa insufficiente'; END IF;
  SELECT * INTO STRICT ad FROM public.adesioni WHERE id=v_id FOR UPDATE;
  SELECT * INTO STRICT pr FROM public.provenienza_adesioni WHERE adesione_id=v_id FOR UPDATE;
  PERFORM 1 FROM public.persone WHERE id=ad.persona_id FOR UPDATE;
  IF ad.stato<>'da_perfezionare' OR ad.verbale_cda_id IS NOT NULL OR pr.categoria NOT IN ('nuova_online','nuova_manualizzata') OR pr.qualifica_id IS NOT NULL THEN RAISE EXCEPTION 'Pratica non deliberabile'; END IF;
  IF pr.richiesta_id IS NOT NULL THEN
   SELECT * INTO STRICT rq FROM public.richieste WHERE id=pr.richiesta_id FOR UPDATE;
   IF rq.persona_id IS DISTINCT FROM ad.persona_id OR rq.stato<>'approvata' OR coalesce(rq.versione_statuto,'') LIKE 'TEST-COLLAUDO-%' OR coalesce(rq.versione_privacy,'') LIKE 'TEST-COLLAUDO-%' OR coalesce(rq.immagini_versione,'') LIKE 'TEST-COLLAUDO-%' THEN RAISE EXCEPTION 'Richiesta incoerente o di collaudo'; END IF;
  END IF;
  v_domanda_il:=pr.presentata_il;
  IF pr.richiesta_id IS NOT NULL THEN
   IF rq.inviata_il IS NULL OR (v_domanda_il IS NOT NULL AND v_domanda_il<>(rq.inviata_il AT TIME ZONE 'Europe/Rome')::date) THEN RAISE EXCEPTION 'Data di presentazione online non verificata'; END IF;
   v_domanda_il:=(rq.inviata_il AT TIME ZONE 'Europe/Rome')::date;
  END IF;
  IF v_domanda_il IS NULL OR v_domanda_il>s.data_seduta THEN RAISE EXCEPTION 'Data di presentazione assente o successiva alla delibera'; END IF;
  IF EXISTS(SELECT 1 FROM public.qualifiche_associative q WHERE q.persona_id=ad.persona_id AND (q.cessata_il IS NULL OR q.cessata_il>=s.data_seduta)) OR EXISTS(SELECT 1 FROM public.adesioni old WHERE old.persona_id=ad.persona_id AND old.id<>ad.id AND old.stato IN ('attiva','sospesa')) THEN RAISE EXCEPTION 'Posizione associativa preesistente da riconciliare'; END IF;
  IF EXISTS(SELECT 1 FROM public.cda_esiti_domande e WHERE (e.adesione_id=ad.id OR (pr.richiesta_id IS NOT NULL AND e.richiesta_id=pr.richiesta_id)) AND (e.esito IN ('ammessa','respinta') OR e.seduta_id=s.id)) THEN RAISE EXCEPTION 'Domanda già deliberata'; END IF;
  IF v_esito='ammessa' THEN
   INSERT INTO public.qualifiche_associative(persona_id,origine,ammessa_il,evidenza_ref) VALUES(ad.persona_id,'delibera',s.data_seduta,'CDA:'||p_operazione::text) RETURNING id INTO v_q;
   INSERT INTO public.eventi_qualifica_associativa(qualifica_id,tipo,data_evento,evidenza_ref) VALUES(v_q,'ammissione',s.data_seduta,'CDA:'||p_operazione::text);
   UPDATE public.provenienza_adesioni SET qualifica_id=v_q WHERE adesione_id=ad.id;
  END IF;
  INSERT INTO public.cda_esiti_domande(delibera_id,seduta_id,adesione_id,richiesta_id,persona_id,esito,motivazione,voti,favorevoli,contrari,astenuti,qualifica_id,presentata_il) VALUES(p_operazione,s.id,ad.id,pr.richiesta_id,ad.persona_id,v_esito,v_motivo,v_voti,nf,nc,na,v_q,v_domanda_il);
 END LOOP;
 RETURN p_operazione;
END $function$
;
REVOKE ALL ON FUNCTION cda14_private.registra_delibera(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- 20261201111530 lab_cda_m04_versioni_recupero_documentale
CREATE TABLE cda14_private.documenti_versioni (
 id uuid PRIMARY KEY,
 seduta_id uuid NOT NULL REFERENCES public.cda_sedute(id) ON DELETE RESTRICT,
 versione integer NOT NULL CHECK(versione>0),
 precedente_id uuid UNIQUE REFERENCES cda14_private.documenti_versioni(id) ON DELETE RESTRICT,
 fonte jsonb NOT NULL,
 fonte_sha256 text NOT NULL CHECK(fonte_sha256 ~ '^[0-9a-f]{64}$'),
 modello_sha256 text NOT NULL CHECK(modello_sha256 ~ '^[0-9a-f]{64}$'),
 nota_revisione text NOT NULL,
 stato text NOT NULL DEFAULT 'prenotata' CHECK(stato IN ('prenotata','verificata_lab')),
 creata_il timestamptz NOT NULL DEFAULT now(),
 verificata_il timestamptz,
 UNIQUE(seduta_id,versione),
 CHECK((versione=1)=(precedente_id IS NULL)),
 CHECK((stato='verificata_lab')=(verificata_il IS NOT NULL))
);
CREATE TABLE cda14_private.documenti_impronte (
 versione_id uuid NOT NULL REFERENCES cda14_private.documenti_versioni(id) ON DELETE RESTRICT,
 formato text NOT NULL CHECK(formato IN ('docx','pdf')),
 percorso text NOT NULL UNIQUE,
 sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 dimensione integer NOT NULL CHECK(dimensione>0 AND dimensione<=10485760),
 PRIMARY KEY(versione_id,formato),
 CHECK(percorso='cda-v14/'||versione_id::text||'/verbale.'||formato)
);
ALTER TABLE cda14_private.documenti_versioni ENABLE ROW LEVEL SECURITY;
ALTER TABLE cda14_private.documenti_impronte ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cda14_private.documenti_versioni,cda14_private.documenti_impronte FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION cda14_private.fonte_documento(p_seduta uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE s public.cda_sedute%ROWTYPE; v jsonb;
BEGIN
 SELECT * INTO STRICT s FROM public.cda_sedute WHERE id=p_seduta;
 IF s.stato<>'conclusa' THEN RAISE EXCEPTION 'Seduta non conclusa'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cda_deliberazioni WHERE seduta_id=s.id) THEN RAISE EXCEPTION 'Nessuna deliberazione'; END IF;
 IF EXISTS(SELECT 1 FROM public.cda_deliberazioni d WHERE d.seduta_id=s.id AND (d.data_delibera<>s.data_seduta OR d.regole_id<>s.regole_id OR NOT EXISTS(SELECT 1 FROM public.cda_esiti_domande e WHERE e.delibera_id=d.id))) THEN RAISE EXCEPTION 'Fonte deliberativa incoerente'; END IF;
 SELECT jsonb_build_object('schema','cda-v14-doc-source-1','seduta',to_jsonb(s),
 'deliberazioni',(SELECT jsonb_agg(jsonb_build_object('id',d.id,'data',d.data_delibera,'in_carica',d.in_carica,'presenti',d.presenti,'presenze',d.presenze_snapshot,'regole',d.regole_snapshot,'esiti',(SELECT jsonb_agg(jsonb_build_object('id',e.id,'persona_id',e.persona_id,'nome',concat_ws(' ',p.nome,p.cognome),'presentata_il',e.presentata_il,'esito',e.esito,'motivazione',e.motivazione,'favorevoli',e.favorevoli,'contrari',e.contrari,'astenuti',e.astenuti,'voti',e.voti,'qualifica_id',e.qualifica_id,'efficacia',CASE WHEN e.esito='ammessa' THEN d.data_delibera END) ORDER BY e.id) FROM public.cda_esiti_domande e JOIN public.persone p ON p.id=e.persona_id WHERE e.delibera_id=d.id)) ORDER BY d.registrata_il,d.id) FROM public.cda_deliberazioni d WHERE d.seduta_id=s.id)) INTO v;
 RETURN v;
END $f$;
CREATE FUNCTION cda14_private.prenota_documento(p_id uuid,p_seduta uuid,p_modello text,p_precedente uuid DEFAULT NULL,p_nota text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE v cda14_private.documenti_versioni%ROWTYPE; prior cda14_private.documenti_versioni%ROWTYPE; fonte jsonb; h text;
BEGIN
 IF p_id IS NULL OR p_seduta IS NULL OR p_modello IS NULL OR p_modello !~ '^[0-9a-f]{64}$' OR p_nota IS NULL OR length(p_nota)>2000 THEN RAISE EXCEPTION 'Parametri documento non validi'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 SELECT * INTO v FROM cda14_private.documenti_versioni WHERE id=p_id;
 IF FOUND THEN
  IF (v.seduta_id,v.modello_sha256,v.precedente_id,v.nota_revisione) IS DISTINCT FROM (p_seduta,p_modello,p_precedente,p_nota) THEN RAISE EXCEPTION 'Chiave documento in conflitto'; END IF;
  RETURN to_jsonb(v);
 END IF;
 PERFORM 1 FROM public.cda_sedute WHERE id=p_seduta FOR UPDATE;
 SELECT * INTO prior FROM cda14_private.documenti_versioni WHERE seduta_id=p_seduta ORDER BY versione DESC LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF prior.id IS DISTINCT FROM p_precedente OR prior.stato<>'verificata_lab' OR length(btrim(p_nota))=0 THEN RAISE EXCEPTION 'Revisione non consentita'; END IF;
 ELSE
  IF p_precedente IS NOT NULL THEN RAISE EXCEPTION 'Versione precedente inesistente'; END IF;
 END IF;
 fonte:=cda14_private.fonte_documento(p_seduta);
 h:=encode(sha256(convert_to(fonte::text,'UTF8')),'hex');
 IF prior.id IS NOT NULL AND prior.fonte_sha256<>h THEN RAISE EXCEPTION 'Fonte modificata: rettifica deliberativa separata'; END IF;
 INSERT INTO cda14_private.documenti_versioni(id,seduta_id,versione,precedente_id,fonte,fonte_sha256,modello_sha256,nota_revisione) VALUES(p_id,p_seduta,coalesce(prior.versione,0)+1,p_precedente,fonte,h,p_modello,p_nota) RETURNING * INTO v;
 RETURN to_jsonb(v);
END $f$;
CREATE FUNCTION cda14_private.registra_impronta_lab(p_id uuid,p_formato text,p_bytes bytea,p_atteso text) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE v cda14_private.documenti_versioni%ROWTYPE; f cda14_private.documenti_impronte%ROWTYPE; h text;
BEGIN
 IF p_formato IS NULL OR p_formato NOT IN ('docx','pdf') OR p_bytes IS NULL OR octet_length(p_bytes) NOT BETWEEN 1 AND 10485760 OR (p_formato='docx' AND octet_length(p_bytes)>3145728) THEN RAISE EXCEPTION 'File non valido'; END IF;
 h:=encode(sha256(p_bytes),'hex');
 IF h IS DISTINCT FROM p_atteso THEN RAISE EXCEPTION 'SHA-256 non corrispondente'; END IF;
 SELECT * INTO STRICT v FROM cda14_private.documenti_versioni WHERE id=p_id FOR UPDATE;
 SELECT * INTO f FROM cda14_private.documenti_impronte WHERE versione_id=p_id AND formato=p_formato;
 IF FOUND THEN
  IF f.sha256<>h OR f.dimensione<>octet_length(p_bytes) THEN RAISE EXCEPTION 'Byte differenti per versione esistente'; END IF;
  RETURN h;
 END IF;
 IF v.stato<>'prenotata' THEN RAISE EXCEPTION 'Versione immutabile'; END IF;
 INSERT INTO cda14_private.documenti_impronte VALUES(p_id,p_formato,'cda-v14/'||p_id::text||'/verbale.'||p_formato,h,octet_length(p_bytes));
 RETURN h;
END $f$;
CREATE FUNCTION cda14_private.conferma_documento_lab(p_id uuid,p_docx bytea,p_pdf bytea) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE v cda14_private.documenti_versioni%ROWTYPE; h text;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 SELECT * INTO STRICT v FROM cda14_private.documenti_versioni WHERE id=p_id FOR UPDATE;
 IF (SELECT count(*) FROM cda14_private.documenti_impronte WHERE versione_id=p_id)<>2 THEN RAISE EXCEPTION 'Coppia documentale incompleta'; END IF;
 IF p_docx IS NULL OR p_pdf IS NULL OR NOT EXISTS(SELECT 1 FROM cda14_private.documenti_impronte WHERE versione_id=p_id AND formato='docx' AND sha256=encode(sha256(p_docx),'hex') AND dimensione=octet_length(p_docx)) OR NOT EXISTS(SELECT 1 FROM cda14_private.documenti_impronte WHERE versione_id=p_id AND formato='pdf' AND sha256=encode(sha256(p_pdf),'hex') AND dimensione=octet_length(p_pdf)) THEN RAISE EXCEPTION 'Coppia documentale alterata'; END IF;
 IF v.stato='verificata_lab' THEN RETURN p_id; END IF;
 h:=encode(sha256(convert_to(cda14_private.fonte_documento(v.seduta_id)::text,'UTF8')),'hex');
 IF h<>v.fonte_sha256 THEN RAISE EXCEPTION 'Fonte deliberativa modificata durante generazione'; END IF;
 UPDATE cda14_private.documenti_versioni SET stato='verificata_lab',verificata_il=now() WHERE id=p_id;
 RETURN p_id;
END $f$;
REVOKE ALL ON FUNCTION cda14_private.fonte_documento(uuid),cda14_private.prenota_documento(uuid,uuid,text,uuid,text),cda14_private.registra_impronta_lab(uuid,text,bytea,text),cda14_private.conferma_documento_lab(uuid,bytea,bytea) FROM PUBLIC,anon,authenticated,service_role;

-- 20261201122908 lab_cda_m05_piani_sottoscrizione_consultazione_bloccati
CREATE TABLE cda14_private.piani_sottoscrizione (
 versione_id uuid PRIMARY KEY REFERENCES cda14_private.documenti_versioni(id) ON DELETE RESTRICT,
 presidente_seduta uuid NOT NULL REFERENCES public.persone(id) ON DELETE RESTRICT,
 segretario_seduta uuid NOT NULL REFERENCES public.persone(id) ON DELETE RESTRICT,
 pdf_sha256 text NOT NULL CHECK(pdf_sha256 ~ '^[0-9a-f]{64}$'),
 fonte_sha256 text NOT NULL CHECK(fonte_sha256 ~ '^[0-9a-f]{64}$'),
 stato text NOT NULL DEFAULT 'bloccato' CHECK(stato='bloccato'),
 predisposto_il timestamptz NOT NULL DEFAULT now(),
 CHECK(presidente_seduta<>segretario_seduta)
);
CREATE TABLE cda14_private.piani_consultazione (
 versione_id uuid PRIMARY KEY REFERENCES cda14_private.piani_sottoscrizione(versione_id) ON DELETE RESTRICT,
 destinatari text NOT NULL DEFAULT 'associati' CHECK(destinatari='associati'),
 stato text NOT NULL DEFAULT 'bloccato' CHECK(stato='bloccato'),
 predisposto_il timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cda14_private.piani_sottoscrizione ENABLE ROW LEVEL SECURITY;
ALTER TABLE cda14_private.piani_consultazione ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cda14_private.piani_sottoscrizione,cda14_private.piani_consultazione FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION cda14_private.prepara_sottoscrizioni(p_versione uuid,p_pdf bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE v cda14_private.documenti_versioni%ROWTYPE; f cda14_private.documenti_impronte%ROWTYPE; piano cda14_private.piani_sottoscrizione%ROWTYPE;
 d jsonb; pr uuid; sg uuid; pr0 uuid; sg0 uuid; n integer;
BEGIN
 IF p_versione IS NULL OR p_pdf IS NULL OR octet_length(p_pdf) NOT BETWEEN 1 AND 10485760 THEN RAISE EXCEPTION 'Parametri documento non validi'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 SELECT * INTO STRICT v FROM cda14_private.documenti_versioni WHERE id=p_versione FOR UPDATE;
 IF v.stato<>'verificata_lab' OR v.verificata_il IS NULL OR EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione) THEN RAISE EXCEPTION 'Versione non corrente o non verificata'; END IF;
 IF v.fonte_sha256<>encode(sha256(convert_to(v.fonte::text,'UTF8')),'hex') THEN RAISE EXCEPTION 'Fonte documentale alterata'; END IF;
 IF (SELECT count(*) FROM cda14_private.documenti_impronte WHERE versione_id=v.id)<>2 THEN RAISE EXCEPTION 'Coppia documentale incompleta'; END IF;
 SELECT * INTO STRICT f FROM cda14_private.documenti_impronte WHERE versione_id=v.id AND formato='pdf';
 IF f.sha256<>encode(sha256(p_pdf),'hex') OR f.dimensione<>octet_length(p_pdf) THEN RAISE EXCEPTION 'PDF diverso dalla versione verificata'; END IF;
 IF jsonb_typeof(v.fonte->'deliberazioni') IS DISTINCT FROM 'array' OR jsonb_array_length(v.fonte->'deliberazioni')=0 THEN RAISE EXCEPTION 'Snapshot deliberativo mancante'; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(v.fonte->'deliberazioni') LOOP
  IF jsonb_typeof(d->'presenze') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Snapshot presenze mancante'; END IF;
  SELECT count(*) INTO n FROM jsonb_array_elements(d->'presenze') p WHERE p->>'presiede'='true';
  IF n<>1 THEN RAISE EXCEPTION 'Presidente della seduta non univoco'; END IF;
  SELECT (p->>'persona_id')::uuid INTO STRICT pr FROM jsonb_array_elements(d->'presenze') p WHERE p->>'presiede'='true' AND p->>'presenza'='presente' AND p->>'diritto_voto'='true';
  SELECT count(*) INTO n FROM jsonb_array_elements(d->'presenze') p WHERE p->>'verbalizza'='true';
  IF n<>1 THEN RAISE EXCEPTION 'Segretario della seduta non univoco'; END IF;
  SELECT (p->>'persona_id')::uuid INTO STRICT sg FROM jsonb_array_elements(d->'presenze') p WHERE p->>'verbalizza'='true' AND p->>'presenza'='presente';
  IF pr IS NULL OR sg IS NULL OR pr=sg THEN RAISE EXCEPTION 'Due firmatari distinti necessari'; END IF;
  IF pr0 IS NULL THEN pr0:=pr; sg0:=sg; ELSIF (pr0,sg0) IS DISTINCT FROM (pr,sg) THEN RAISE EXCEPTION 'Firmatari discordanti nella seduta: verifica necessaria'; END IF;
 END LOOP;
 SELECT * INTO piano FROM cda14_private.piani_sottoscrizione WHERE versione_id=v.id;
 IF FOUND THEN
  IF (piano.presidente_seduta,piano.segretario_seduta,piano.pdf_sha256,piano.fonte_sha256) IS DISTINCT FROM (pr0,sg0,f.sha256,v.fonte_sha256) THEN RAISE EXCEPTION 'Piano incompatibile con la versione'; END IF;
  RETURN to_jsonb(piano);
 END IF;
 INSERT INTO cda14_private.piani_sottoscrizione(versione_id,presidente_seduta,segretario_seduta,pdf_sha256,fonte_sha256) VALUES(v.id,pr0,sg0,f.sha256,v.fonte_sha256) RETURNING * INTO piano;
 INSERT INTO cda14_private.piani_consultazione(versione_id) VALUES(v.id);
 RETURN to_jsonb(piano);
END $f$;

-- Checks candidate identity, not a signature, and never authorizes signing.
CREATE FUNCTION cda14_private.candidato_firmatario(p_versione uuid,p_ruolo text,p_pdf_sha256 text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 SELECT coalesce(public.account_corrente_abilitato() AND EXISTS(
 SELECT 1 FROM cda14_private.piani_sottoscrizione p
 JOIN cda14_private.documenti_versioni v ON v.id=p.versione_id
 JOIN cda14_private.documenti_impronte f ON f.versione_id=v.id AND f.formato='pdf'
 JOIN public.collegamenti_persone c ON c.utente_id=auth.uid() AND c.relazione='titolare'
 AND c.persona_id=CASE p_ruolo WHEN 'presidente_seduta' THEN p.presidente_seduta WHEN 'segretario_seduta' THEN p.segretario_seduta END
 WHERE p.versione_id=p_versione AND v.stato='verificata_lab'
 AND p.pdf_sha256=p_pdf_sha256 AND f.sha256=p.pdf_sha256
 AND v.fonte_sha256=p.fonte_sha256 AND v.fonte_sha256=encode(sha256(convert_to(v.fonte::text,'UTF8')),'hex')
 AND NOT EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione)
 ),false)
$f$;

-- Membership candidate check, independent of seasonal dues, FIPSAS or app role.
-- Tutor association allowed only on existing staff-managed relation and known minor age.
CREATE FUNCTION cda14_private.titolo_consultazione_cda() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 SELECT coalesce(public.account_corrente_abilitato() AND EXISTS(
 SELECT 1 FROM public.collegamenti_persone c JOIN public.qualifiche_associative q ON q.persona_id=c.persona_id JOIN public.persone p ON p.id=c.persona_id
 WHERE c.utente_id=auth.uid()
 AND (q.ammessa_il<=(now() AT TIME ZONE 'Europe/Rome')::date OR (q.ammessa_il IS NULL AND q.origine='storica_documentata'))
 AND (q.cessata_il IS NULL OR q.cessata_il>(now() AT TIME ZONE 'Europe/Rome')::date)
 AND (c.relazione='titolare' OR (c.relazione='tutore' AND p.data_nascita IS NOT NULL AND p.data_nascita<=(now() AT TIME ZONE 'Europe/Rome')::date AND p.data_nascita>((now() AT TIME ZONE 'Europe/Rome')::date-interval '18 years')::date))
 ),false)
$f$;
-- No production API, no signing, no publication, no download. Explicit hard gate;
-- future release must replace these functions through separately authorized migration.
CREATE FUNCTION cda14_private.puo_sottoscrivere_cda(p_versione uuid,p_ruolo text,p_pdf_sha256 text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$ SELECT false $f$;
CREATE FUNCTION cda14_private.puo_consultare_cda(p_versione uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$ SELECT false $f$;
REVOKE ALL ON FUNCTION cda14_private.prepara_sottoscrizioni(uuid,bytea),cda14_private.candidato_firmatario(uuid,text,text),cda14_private.titolo_consultazione_cda(),cda14_private.puo_sottoscrivere_cda(uuid,text,text),cda14_private.puo_consultare_cda(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- 20261201123757 lab_cda_m06_compatibilita_associazioni_guard
-- Laboratory only. Additive guards; no backfill and no replacement of legacy functions.
CREATE FUNCTION cda14_private.verifica_provenienza_adesione() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE a public.adesioni%ROWTYPE; q public.qualifiche_associative%ROWTYPE;
BEGIN
 PERFORM public.blocco_tess_p321();
 IF TG_OP='DELETE' THEN
  IF OLD.categoria<>'da_classificare' THEN RAISE EXCEPTION 'Provenienza classificata non cancellabile' USING ERRCODE='P3901'; END IF;
  RETURN OLD;
 END IF;
 SELECT * INTO STRICT a FROM public.adesioni WHERE id=NEW.adesione_id FOR UPDATE;
 IF TG_OP='UPDATE' AND (NEW.adesione_id<>OLD.adesione_id OR (OLD.categoria<>'da_classificare' AND (NEW.categoria,NEW.richiesta_id,NEW.evidenza_ref,NEW.presentata_il) IS DISTINCT FROM (OLD.categoria,OLD.richiesta_id,OLD.evidenza_ref,OLD.presentata_il)) OR (OLD.qualifica_id IS NOT NULL AND NEW.qualifica_id IS DISTINCT FROM OLD.qualifica_id)) THEN
  RAISE EXCEPTION 'Provenienza o qualifica già classificata: rettifica separata' USING ERRCODE='P3901';
 END IF;
 IF NEW.richiesta_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.richieste r WHERE r.id=NEW.richiesta_id AND r.persona_id=a.persona_id) THEN RAISE EXCEPTION 'Richiesta di altra persona' USING ERRCODE='P3901'; END IF;
 IF NEW.categoria IN ('nuova_online','nuova_manualizzata') AND EXISTS(SELECT 1 FROM public.cda_adesioni WHERE adesione_id=a.id) THEN RAISE EXCEPTION 'Pratica già assegnata a verbale legacy' USING ERRCODE='P3901'; END IF;
 IF NEW.categoria IN ('nuova_online','nuova_manualizzata') AND (a.stato<>'da_perfezionare' OR a.verbale_cda_id IS NOT NULL) THEN RAISE EXCEPTION 'Nuova ammissione non classificabile' USING ERRCODE='P3901'; END IF;
 IF NEW.qualifica_id IS NOT NULL THEN
  SELECT * INTO STRICT q FROM public.qualifiche_associative WHERE id=NEW.qualifica_id;
  IF q.persona_id<>a.persona_id THEN RAISE EXCEPTION 'Qualifica di altra persona' USING ERRCODE='P3901'; END IF;
  IF NEW.categoria IN ('nuova_online','nuova_manualizzata') AND (q.origine<>'delibera' OR NOT EXISTS(SELECT 1 FROM public.eventi_qualifica_associativa e WHERE e.qualifica_id=q.id AND e.tipo='ammissione' AND e.data_evento=q.ammessa_il)) THEN RAISE EXCEPTION 'Qualifica non derivante dal motore deliberativo' USING ERRCODE='P3901'; END IF;
 END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER cda14_provenienza_guard BEFORE INSERT OR UPDATE OR DELETE ON public.provenienza_adesioni FOR EACH ROW EXECUTE FUNCTION cda14_private.verifica_provenienza_adesione();

-- Existing legacy statement-level lock runs before this row trigger.
-- Private definer is used only for the trigger to read protected tables, not as an API.
CREATE FUNCTION cda14_private.proteggi_attivazione_annuale() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE pr public.provenienza_adesioni%ROWTYPE; q public.qualifiche_associative%ROWTYPE; oggi date:=(now() AT TIME ZONE 'Europe/Rome')::date;
BEGIN
 IF TG_OP='INSERT' THEN RETURN NEW; END IF;
 SELECT * INTO pr FROM public.provenienza_adesioni WHERE adesione_id=OLD.id;
 IF pr.adesione_id IS NULL THEN RETURN NEW; END IF; -- transitional legacy path, no fabricated classification
 IF (NEW.persona_id,NEW.stagione_id) IS DISTINCT FROM (OLD.persona_id,OLD.stagione_id) AND (pr.adesione_id IS NOT NULL OR OLD.stato IN ('attiva','sospesa') OR NEW.stato='attiva') THEN
  RAISE EXCEPTION 'Identità della posizione associativa protetta' USING ERRCODE='P3902';
 END IF;
 IF NEW.stato<>'attiva' OR (OLD.stato='attiva' AND NEW.verbale_cda_id IS NOT DISTINCT FROM OLD.verbale_cda_id) THEN RETURN NEW; END IF;
 IF pr.adesione_id IS NULL OR pr.categoria IN ('da_classificare','collaudo') OR pr.qualifica_id IS NULL THEN RAISE EXCEPTION 'Attivazione sospesa: qualifica associativa da verificare' USING ERRCODE='P3902'; END IF;
 SELECT * INTO q FROM public.qualifiche_associative WHERE id=pr.qualifica_id;
 IF q.id IS NULL OR q.persona_id<>NEW.persona_id OR q.cessata_il IS NOT NULL OR (q.ammessa_il IS NULL AND q.origine<>'storica_documentata') OR q.ammessa_il>oggi THEN RAISE EXCEPTION 'Qualifica associativa non corrente' USING ERRCODE='P3902'; END IF;
 IF pr.categoria IN ('nuova_online','nuova_manualizzata') THEN
  IF NEW.verbale_cda_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM public.cda_esiti_domande e JOIN public.cda_deliberazioni d ON d.id=e.delibera_id WHERE e.adesione_id=OLD.id AND e.persona_id=NEW.persona_id AND e.qualifica_id=q.id AND e.esito='ammessa' AND d.data_delibera=q.ammessa_il AND e.richiesta_id IS NOT DISTINCT FROM pr.richiesta_id) THEN RAISE EXCEPTION 'Ammissione CDA v1.4 non verificata' USING ERRCODE='P3902'; END IF;
 END IF;
 -- Legacy trigger still independently checks staff / approved legacy minutes.
 RETURN NEW;
END $f$;
CREATE TRIGGER cda14_attivazione_guard BEFORE INSERT OR UPDATE ON public.adesioni FOR EACH ROW EXECUTE FUNCTION cda14_private.proteggi_attivazione_annuale();

CREATE FUNCTION cda14_private.proteggi_collegamento_legacy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 PERFORM public.blocco_tess_p321();
 IF EXISTS(SELECT 1 FROM public.provenienza_adesioni p WHERE p.adesione_id=NEW.adesione_id AND p.categoria IN ('nuova_online','nuova_manualizzata','collaudo')) THEN
  RAISE EXCEPTION 'Pratica riservata al nuovo procedimento CDA' USING ERRCODE='P3903';
 END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER cda14_collegamento_legacy_guard BEFORE INSERT OR UPDATE ON public.cda_adesioni FOR EACH ROW EXECUTE FUNCTION cda14_private.proteggi_collegamento_legacy();

CREATE VIEW cda14_private.posizioni_associative AS
 SELECT a.id AS adesione_id,a.persona_id,a.stagione_id,a.stato AS stato_annuale,pr.categoria,pr.qualifica_id,q.ammessa_il,q.cessata_il,
 CASE WHEN q.id IS NULL THEN 'non_verificata' WHEN q.cessata_il IS NOT NULL THEN 'cessata' WHEN q.ammessa_il>(now() AT TIME ZONE 'Europe/Rome')::date THEN 'futura' ELSE 'corrente' END AS stato_qualifica,
 e.esito AS ultimo_esito,d.data_delibera
 FROM public.adesioni a LEFT JOIN public.provenienza_adesioni pr ON pr.adesione_id=a.id LEFT JOIN public.qualifiche_associative q ON q.id=pr.qualifica_id AND q.persona_id=a.persona_id
 LEFT JOIN LATERAL (SELECT x.* FROM public.cda_esiti_domande x JOIN public.cda_deliberazioni y ON y.id=x.delibera_id WHERE x.adesione_id=a.id ORDER BY y.data_delibera DESC,y.registrata_il DESC,x.id DESC LIMIT 1) e ON true
 LEFT JOIN public.cda_deliberazioni d ON d.id=e.delibera_id;
ALTER VIEW cda14_private.posizioni_associative SET (security_invoker=true);
REVOKE ALL ON cda14_private.posizioni_associative FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION cda14_private.verifica_provenienza_adesione(),cda14_private.proteggi_attivazione_annuale(),cda14_private.proteggi_collegamento_legacy() FROM PUBLIC,anon,authenticated,service_role;

-- 20261201124124 lab_cda_m06_blocchi_residui_e_lock_condiviso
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
REVOKE ALL ON FUNCTION cda14_private.proteggi_attivazione_annuale() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER aaa_tess_statement_lock BEFORE INSERT OR UPDATE OR DELETE ON public.provenienza_adesioni FOR EACH STATEMENT EXECUTE FUNCTION public.serializza_scrittura_tess_p321();
CREATE TRIGGER aaa_tess_statement_lock BEFORE INSERT OR UPDATE OR DELETE ON public.cda_adesioni FOR EACH STATEMENT EXECUTE FUNCTION public.serializza_scrittura_tess_p321();
CREATE TRIGGER aaa_tess_statement_lock BEFORE INSERT OR UPDATE OR DELETE ON public.qualifiche_associative FOR EACH STATEMENT EXECUTE FUNCTION public.serializza_scrittura_tess_p321();
CREATE TRIGGER aaa_tess_statement_lock BEFORE INSERT OR UPDATE OR DELETE ON public.eventi_qualifica_associativa FOR EACH STATEMENT EXECUTE FUNCTION public.serializza_scrittura_tess_p321();

-- 20261201133254 lab_cda_h2_lock_precoce_e_riconciliazione_legacy
CREATE FUNCTION cda14_private.verifica_pendente_legacy(p_verbale uuid) RETURNS void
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
REVOKE ALL ON FUNCTION cda14_private.verifica_pendente_legacy(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.collega_anagrafica_e_approva(p_id uuid, p_persona uuid, p_verifiche_confermate boolean, p_nota_interna text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 r public.richieste%ROWTYPE;
 p public.persone%ROWTYPE;
 s uuid;
 e text;
 minore boolean;
 tutore uuid;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) THEN
  RAISE EXCEPTION 'Accesso negato' USING ERRCODE='42501';
 END IF;
 PERFORM public.blocco_tess_p321();
 IF p_verifiche_confermate IS NOT TRUE OR length(btrim(coalesce(p_nota_interna,'')))<10 THEN
  RAISE EXCEPTION 'Confermare le verifiche preliminari';
 END IF;
 SELECT * INTO r FROM public.richieste WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR r.stato<>'in_verifica' OR r.persona_id IS NOT NULL THEN
  RAISE EXCEPTION 'Domanda non in verifica';
 END IF;
 minore:=r.data_nascita > (current_date-interval '18 years')::date;
 IF NOT r.presa_visione OR NOT r.flag_statuto OR NOT r.flag_privacy
  OR nullif(btrim(r.versione_statuto),'') IS NULL OR nullif(btrim(r.versione_privacy),'') IS NULL
  OR r.versione_statuto='DA_CONFIGURARE' OR r.versione_privacy='DA_CONFIGURARE'
 THEN RAISE EXCEPTION 'Presa visione mancante'; END IF;
 -- Serializes competing link writers, including legacy paths.
 LOCK TABLE public.collegamenti_persone IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO p FROM public.persone WHERE id=p_persona FOR UPDATE;
 IF NOT FOUND OR nullif(btrim(r.codice_fiscale),'') IS NULL
  OR upper(btrim(p.codice_fiscale)) IS DISTINCT FROM upper(btrim(r.codice_fiscale))
  OR lower(btrim(p.nome)) IS DISTINCT FROM lower(btrim(r.nome))
  OR lower(btrim(p.cognome)) IS DISTINCT FROM lower(btrim(r.cognome))
  OR p.data_nascita IS DISTINCT FROM r.data_nascita
 THEN RAISE EXCEPTION 'Identità non coincidente'; END IF;
 IF EXISTS (SELECT 1 FROM public.persone x WHERE x.id<>p.id
  AND (upper(btrim(x.codice_fiscale))=upper(btrim(r.codice_fiscale))
   OR (lower(btrim(x.nome))=lower(btrim(r.nome)) AND lower(btrim(x.cognome))=lower(btrim(r.cognome)) AND x.data_nascita=r.data_nascita)))
 THEN RAISE EXCEPTION 'Anagrafica potenzialmente duplicata: approvazione bloccata'; END IF;
 SELECT email INTO e FROM auth.users WHERE id=r.utente_id AND email_confirmed_at IS NOT NULL;
 IF nullif(btrim(e),'') IS NULL THEN RAISE EXCEPTION 'Account già associato: verifica necessaria'; END IF;
 SELECT id INTO STRICT s FROM public.stagioni WHERE attiva=true;
 IF minore THEN
  -- Existing authoritative guardian relation, with the verified login as
  -- holder of that guardian identity. Never infer guardianship from names.
  SELECT g.id INTO tutore
   FROM public.relazioni_tutori rt JOIN public.persone g ON g.id=rt.tutore_id
   JOIN public.collegamenti_persone cp ON cp.persona_id=g.id
   WHERE rt.minore_id=p.id AND cp.utente_id=r.utente_id AND cp.relazione='titolare'
    AND lower(btrim(g.nome))=lower(btrim(r.nome_tutore))
    AND lower(btrim(g.cognome))=lower(btrim(r.cognome_tutore))
    AND lower(btrim(rt.parentela))=lower(btrim(r.parentela_tutore))
    AND lower(btrim(g.email))=lower(btrim(e))
   FOR UPDATE OF rt,g;
  IF tutore IS NULL OR EXISTS(SELECT 1 FROM public.collegamenti_persone c
    WHERE c.persona_id=p.id AND c.utente_id=r.utente_id AND c.relazione<>'tutore')
  THEN RAISE EXCEPTION 'Collegamento tutore da verificare separatamente'; END IF;
  INSERT INTO public.collegamenti_persone(utente_id,persona_id,relazione)
   VALUES(r.utente_id,p.id,'tutore') ON CONFLICT(utente_id,persona_id) DO NOTHING;
  INSERT INTO public.ruoli_utente(utente_id,ruolo) VALUES(r.utente_id,'tutore') ON CONFLICT DO NOTHING;
 ELSE
  IF EXISTS (SELECT 1 FROM public.collegamenti_persone c WHERE
    (c.persona_id=p.id AND (c.utente_id<>r.utente_id OR c.relazione<>'titolare'))
    OR (c.utente_id=r.utente_id AND c.persona_id<>p.id AND c.relazione='titolare'))
   OR (nullif(btrim(p.email),'') IS NOT NULL AND lower(btrim(p.email))<>lower(btrim(e)))
  THEN RAISE EXCEPTION 'Account già associato: verifica necessaria'; END IF;
  INSERT INTO public.collegamenti_persone(utente_id,persona_id,relazione)
   VALUES(r.utente_id,p.id,'titolare') ON CONFLICT(utente_id,persona_id) DO NOTHING;
  INSERT INTO public.ruoli_utente(utente_id,ruolo) VALUES(r.utente_id,'socio') ON CONFLICT DO NOTHING;
 END IF;
 INSERT INTO public.adesioni(persona_id,stagione_id,stato)
 VALUES(p.id,s,'da_perfezionare') ON CONFLICT(persona_id,stagione_id) DO NOTHING;
 UPDATE public.richieste SET stato='approvata',persona_id=p.id,
  nota_pubblica='La domanda è stata approvata. Consulta la tua posizione associativa.',
  esaminatore_id=auth.uid(),esaminata_il=now(),modificato_il=now() WHERE id=r.id;
 INSERT INTO public.eventi_pratica(richiesta_id,attore_id,evento,nota_interna)
 VALUES(r.id,auth.uid(),'approvata','Collegamento esplicito ad anagrafica esistente: '||btrim(p_nota_interna));
END $function$;

CREATE OR REPLACE FUNCTION public.finalizza_verbale_cda(p_verbale uuid, p_percorso_pdf text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.cda_verbali%rowtype;
begin
 if not (public.is_staff() or public.is_board()) then raise exception 'Non autorizzato'; end if;
 PERFORM public.blocco_tess_p321();
 select * into v from public.cda_verbali where id=p_verbale for update;
 if not found or v.stato<>'in_approvazione' or p_percorso_pdf is null or
 p_percorso_pdf not in (v.id::text||'/definitivo.pdf',regexp_replace(v.percorso_docx,'[.]docx$','.deliberato.pdf')) or
 not exists(select 1 from public.cda_votanti where verbale_id=v.id) or
 not exists(select 1 from storage.objects where bucket_id='sesto-cda' and name=p_percorso_pdf) or
 (select count(*) from public.cda_voti where verbale_id=v.id)<>
 (select count(*) from public.cda_votanti where verbale_id=v.id)
 then raise exception 'Quorum / documento non valido'; end if;
 PERFORM cda14_private.verifica_pendente_legacy(v.id);
 update public.cda_verbali set stato='approvato',approvato_il=now(),percorso_pdf=p_percorso_pdf where id=v.id;
 update public.adesioni set stato='attiva',data_approvazione=now(),verbale_cda_id=v.id
 where id in(select adesione_id from public.cda_adesioni where verbale_id=v.id) and stato='da_perfezionare';
 if (select count(*) from public.cda_adesioni where verbale_id=v.id)<>
 (select count(*) from public.adesioni where verbale_cda_id=v.id) then raise exception 'Adesioni non approvabili'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.prepara_verbale_cda(p_verbale uuid, p_adesioni uuid[] DEFAULT ARRAY[]::uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.cda_verbali%rowtype; n int; v_selected int;
begin
 if not public.is_staff() then raise exception 'Solo staff'; end if;
 PERFORM public.blocco_tess_p321();
 select * into v from public.cda_verbali where id=p_verbale for update;
 if not found or v.stato<>'bozza' then raise exception 'Verbale non modificabile'; end if;
 if coalesce(array_length(p_adesioni,1),0)>0 and v.tipo='Gestione Ordinaria / Altro' then raise exception 'Tipo verbale incompatibile'; end if;
 insert into public.cda_votanti(verbale_id,utente_id,persona_id)
 select v.id,cp.utente_id,c.persona_id from public.cda_componenti c
 join public.collegamenti_persone cp on cp.persona_id=c.persona_id and cp.relazione='titolare'
 join public.ruoli_utente r on r.utente_id=cp.utente_id and r.ruolo='consigliere_cda'::public.ruolo_app
 where c.dal<=v.data_consiglio and c.al>=v.data_consiglio;
 get diagnostics n=row_count;
 if n=0 then raise exception 'Nessun consigliere autenticato per la seduta'; end if;
 if exists(select 1 from public.cda_componenti c where c.dal<=v.data_consiglio and c.al>=v.data_consiglio
 and not exists(select 1 from public.cda_votanti x where x.verbale_id=v.id and x.persona_id=c.persona_id))
 then raise exception 'Un consigliere in carica non ha un account collegato'; end if;
 if coalesce(array_length(p_adesioni,1),0)>0 then
  select count(*) into v_selected from public.adesioni where id=any(p_adesioni) and stato='da_perfezionare';
  if v_selected<>cardinality(p_adesioni) or v_selected<> (select count(distinct x) from unnest(p_adesioni) x) then raise exception 'Adesioni non valide o duplicate'; end if;
  insert into public.cda_adesioni(verbale_id,adesione_id) select v.id,unnest(p_adesioni);
 end if;
 update public.cda_verbali set stato='in_approvazione' where id=v.id;
end $function$;

CREATE OR REPLACE FUNCTION public.sostituisci_verbale(p_vecchio uuid, p_docx text, p_nuovo uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.cda_verbali%rowtype; ids uuid[]; path text:=p_nuovo::text||'/bozza.docx';
begin
 if not public.is_staff() then raise exception 'Solo segreteria'; end if;
 PERFORM public.blocco_tess_p321();
 select * into v from public.cda_verbali where id=p_vecchio for update;
 if not found or v.percorso_docx<>p_docx or v.stato not in ('approvato','in_approvazione') or exists(select 1 from public.cda_verbali where precedente_id=v.id)
 or not exists(select 1 from storage.objects where bucket_id='sesto-cda' and name=path)
 or not exists(select 1 from storage.objects where bucket_id='sesto-cda' and name=p_nuovo::text||'/bozza.anteprima.pdf')
 then raise exception 'Versione non disponibile'; end if;
 insert into public.cda_verbali(id,precedente_id,data_consiglio,oggetto,tipo,percorso_docx,creato_da) values(p_nuovo,v.id,v.data_consiglio,v.oggetto,v.tipo,path,auth.uid());
 if v.stato='in_approvazione' then
  select array_agg(adesione_id) into ids from public.cda_adesioni where verbale_id=v.id;
  update public.cda_verbali set stato='sostituito',adesioni_storiche=ids where id=v.id;
  delete from public.cda_adesioni where verbale_id=v.id;
 end if;
 perform public.prepara_verbale_cda(p_nuovo,coalesce(ids,'{}'));
end $function$;

CREATE OR REPLACE FUNCTION public.valuta_domanda(p_id uuid, p_esito text, p_messaggio text DEFAULT NULL::text, p_nota_interna text DEFAULT NULL::text, p_verifiche_confermate boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_r public.richieste%rowtype;
  v_persona_id uuid;
  v_tutore_id uuid;
  v_stagione uuid;
  v_email text;
  v_minore boolean;
begin
  if not public.is_staff() then raise exception 'Accesso negato'; end if;
 PERFORM public.blocco_tess_p321();
  select * into v_r from public.richieste where id=p_id for update;
  if not found or v_r.stato <> 'in_verifica' then
    raise exception 'Domanda non in verifica';
  end if;
  if p_esito not in ('approvata','integrazione','respinta') then
    raise exception 'Esito non riconosciuto';
  end if;
  if p_esito = 'integrazione' and length(btrim(coalesce(p_messaggio,''))) < 10 then
    raise exception 'Indicare i dati da integrare (almeno 10 caratteri)';
  end if;
  if p_esito = 'respinta' and length(btrim(coalesce(p_nota_interna,''))) < 10 then
    raise exception 'Motivazione interna obbligatoria (almeno 10 caratteri)';
  end if;
  if p_esito = 'approvata' then
    if p_verifiche_confermate is not true then raise exception 'Confermare le verifiche preliminari'; end if;
    if not v_r.presa_visione then raise exception 'Presa visione mancante'; end if;
    select id into v_stagione from public.stagioni where attiva=true;
    if v_stagione is null then raise exception 'Configurare una stagione attiva'; end if;
    -- Non collegare mai automaticamente una pratica a un omonimo o CF esistente:
    -- la segreteria deve risolvere esplicitamente ogni duplicazione.
    if (v_r.codice_fiscale is not null and exists (
      select 1 from public.persone where upper(codice_fiscale)=upper(v_r.codice_fiscale)
    )) or exists (
      select 1 from public.persone where lower(nome)=lower(v_r.nome)
        and lower(cognome)=lower(v_r.cognome) and data_nascita=v_r.data_nascita
    ) then raise exception 'Anagrafica potenzialmente duplicata: approvazione bloccata'; end if;

    select email into v_email from auth.users where id=v_r.utente_id;
    v_minore := v_r.data_nascita > (current_date - interval '18 years')::date;
    insert into public.persone(nome,cognome,data_nascita,luogo_nascita,codice_fiscale,
      indirizzo,cap,comune,email,telefono)
    values(v_r.nome,v_r.cognome,v_r.data_nascita,v_r.luogo_nascita,v_r.codice_fiscale,
      v_r.indirizzo,v_r.cap,v_r.comune,case when not v_minore then v_email end,v_r.telefono)
    returning id into v_persona_id;

    if v_minore then
      insert into public.persone(nome,cognome,email,telefono)
      values(v_r.nome_tutore,v_r.cognome_tutore,v_email,v_r.telefono)
      returning id into v_tutore_id;
      insert into public.collegamenti_persone(utente_id,persona_id,relazione)
        values(v_r.utente_id,v_tutore_id,'titolare'), (v_r.utente_id,v_persona_id,'tutore');
      insert into public.relazioni_tutori(minore_id,tutore_id,parentela)
        values(v_persona_id,v_tutore_id,v_r.parentela_tutore);
      insert into public.ruoli_utente(utente_id,ruolo) values(v_r.utente_id,'tutore') on conflict do nothing;
    else
      insert into public.collegamenti_persone(utente_id,persona_id,relazione)
        values(v_r.utente_id,v_persona_id,'titolare');
      insert into public.ruoli_utente(utente_id,ruolo) values(v_r.utente_id,'socio') on conflict do nothing;
    end if;
    insert into public.adesioni(persona_id,stagione_id,stato)
      values(v_persona_id,v_stagione,'da_perfezionare');
  end if;

  update public.richieste set
    stato=case p_esito when 'integrazione' then 'integrazione_richiesta'::public.stato_domanda
      when 'respinta' then 'respinta'::public.stato_domanda
      else 'approvata'::public.stato_domanda end,
    nota_pubblica=case when p_esito='integrazione' then btrim(p_messaggio)
      when p_esito='respinta' then 'La domanda non è stata accolta. Contatta la segreteria per informazioni.'
      else 'La domanda è stata approvata. La posizione associativa è da perfezionare.' end,
    persona_id=case when p_esito='approvata' then v_persona_id else persona_id end,
    esaminatore_id=auth.uid(), esaminata_il=now(), modificato_il=now()
  where id=p_id;
  insert into public.eventi_pratica(richiesta_id,attore_id,evento,nota_interna)
    values(p_id,auth.uid(),p_esito,nullif(btrim(p_nota_interna),''));
end;
$function$;


-- 20261201133503 lab_cda_h2_arresto_conservativo
CREATE TABLE cda14_private.stato_operativo_lab(
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 nuove_scritture boolean NOT NULL,
 modificato_il timestamptz NOT NULL DEFAULT now()
);
INSERT INTO cda14_private.stato_operativo_lab(id,nuove_scritture) VALUES(true,true);
ALTER TABLE cda14_private.stato_operativo_lab ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cda14_private.stato_operativo_lab FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION cda14_private.imposta_arresto_lab(p_arresto boolean) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
BEGIN
 IF p_arresto IS NULL THEN RAISE EXCEPTION 'Stato operativo non valido'; END IF;
 PERFORM public.blocco_tess_p321();
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 UPDATE cda14_private.stato_operativo_lab SET nuove_scritture=NOT p_arresto,modificato_il=now() WHERE id=true;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stato operativo assente'; END IF;
END $f$;
CREATE FUNCTION cda14_private.verifica_scrittura_lab() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE v boolean;
BEGIN
 SELECT nuove_scritture INTO v FROM cda14_private.stato_operativo_lab WHERE id=true FOR SHARE;
 IF v IS DISTINCT FROM true THEN RAISE EXCEPTION 'Nuove scritture CDA sospese: arresto conservativo' USING ERRCODE='P3905'; END IF;
 RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION cda14_private.imposta_arresto_lab(boolean),cda14_private.verifica_scrittura_lab() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER cda14_arresto_delibere BEFORE INSERT OR UPDATE OR DELETE ON public.cda_deliberazioni FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_esiti BEFORE INSERT OR UPDATE OR DELETE ON public.cda_esiti_domande FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_versioni BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.documenti_versioni FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_impronte BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.documenti_impronte FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_sottoscrizioni BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.piani_sottoscrizione FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_consultazione BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.piani_consultazione FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();

-- 20261201150510 lab_cda_h3_conferma_singola_e_consultazione
CREATE TABLE cda14_private.piani_conferma_singola(
 versione_id uuid PRIMARY KEY REFERENCES cda14_private.documenti_versioni(id),
 presidente_seduta uuid NOT NULL REFERENCES public.persone(id),
 segretario_seduta uuid NOT NULL REFERENCES public.persone(id),
 pdf_sha256 text NOT NULL CHECK(pdf_sha256 ~ '^[0-9a-f]{64}$'),
 fonte_sha256 text NOT NULL CHECK(fonte_sha256 ~ '^[0-9a-f]{64}$'),
 conferme_richieste smallint NOT NULL DEFAULT 1 CHECK(conferme_richieste=1),
 mfa_aggiuntiva boolean NOT NULL DEFAULT false CHECK(NOT mfa_aggiuntiva),
 stato text NOT NULL DEFAULT 'bloccato' CHECK(stato='bloccato')
);
CREATE FUNCTION cda14_private.prepara_conferma_singola(p_versione uuid,p_pdf bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE v cda14_private.documenti_versioni%ROWTYPE; f cda14_private.documenti_impronte%ROWTYPE; d jsonb; pr uuid; sg uuid; pr0 uuid; sg0 uuid; piano cda14_private.piani_conferma_singola%ROWTYPE;
BEGIN
 IF p_pdf IS NULL OR octet_length(p_pdf) NOT BETWEEN 1 AND 10485760 THEN RAISE EXCEPTION 'PDF non valido'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 SELECT * INTO STRICT v FROM cda14_private.documenti_versioni WHERE id=p_versione FOR UPDATE;
 IF v.stato<>'verificata_lab' OR v.verificata_il IS NULL OR EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione) OR v.fonte_sha256<>encode(sha256(convert_to(v.fonte::text,'UTF8')),'hex') THEN RAISE EXCEPTION 'Versione non corrente o non verificata'; END IF;
 SELECT * INTO STRICT f FROM cda14_private.documenti_impronte WHERE versione_id=v.id AND formato='pdf';
 IF f.sha256<>encode(sha256(p_pdf),'hex') OR f.dimensione<>octet_length(p_pdf) OR (SELECT count(*) FROM cda14_private.documenti_impronte WHERE versione_id=v.id)<>2 THEN RAISE EXCEPTION 'Impronta o coppia documentale non valida'; END IF;
 IF jsonb_typeof(v.fonte->'deliberazioni') IS DISTINCT FROM 'array' OR jsonb_array_length(v.fonte->'deliberazioni')=0 THEN RAISE EXCEPTION 'Snapshot mancante'; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(v.fonte->'deliberazioni') LOOP
 SELECT (x->>'persona_id')::uuid INTO STRICT pr FROM jsonb_array_elements(d->'presenze') x WHERE x->>'presiede'='true' AND x->>'presenza'='presente' AND x->>'diritto_voto'='true';
 SELECT (x->>'persona_id')::uuid INTO STRICT sg FROM jsonb_array_elements(d->'presenze') x WHERE x->>'verbalizza'='true' AND x->>'presenza'='presente';
 IF pr IS NULL OR sg IS NULL THEN RAISE EXCEPTION 'Cariche mancanti'; END IF;
 IF pr0 IS NULL THEN pr0:=pr; sg0:=sg; ELSIF (pr0,sg0) IS DISTINCT FROM (pr,sg) THEN RAISE EXCEPTION 'Cariche discordanti: verifica necessaria'; END IF;
 END LOOP;
 INSERT INTO cda14_private.piani_conferma_singola(versione_id,presidente_seduta,segretario_seduta,pdf_sha256,fonte_sha256) VALUES(v.id,pr0,sg0,f.sha256,v.fonte_sha256) ON CONFLICT(versione_id) DO NOTHING;
 SELECT * INTO STRICT piano FROM cda14_private.piani_conferma_singola WHERE versione_id=v.id;
 IF (piano.presidente_seduta,piano.segretario_seduta,piano.pdf_sha256,piano.fonte_sha256) IS DISTINCT FROM (pr0,sg0,f.sha256,v.fonte_sha256) THEN RAISE EXCEPTION 'Piano incompatibile'; END IF;
 RETURN to_jsonb(piano);
END $f$;
CREATE FUNCTION cda14_private.candidato_conferma_singola(p_versione uuid,p_hash text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 SELECT coalesce(public.account_corrente_abilitato() AND EXISTS(
 SELECT 1 FROM cda14_private.piani_conferma_singola p JOIN cda14_private.documenti_versioni v ON v.id=p.versione_id
 JOIN cda14_private.documenti_impronte f ON f.versione_id=v.id AND f.formato='pdf'
 JOIN public.collegamenti_persone c ON c.utente_id=auth.uid() AND c.relazione='titolare' AND c.persona_id IN (p.presidente_seduta,p.segretario_seduta)
 WHERE p.versione_id=p_versione AND p.pdf_sha256=p_hash AND p.pdf_sha256=f.sha256 AND v.stato='verificata_lab' AND p.fonte_sha256=v.fonte_sha256 AND v.fonte_sha256=encode(sha256(convert_to(v.fonte::text,'UTF8')),'hex')
 AND NOT EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione)),false)
$f$;
CREATE FUNCTION cda14_private.puo_confermare_ufficialmente(uuid,text) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$ SELECT false $f$;
CREATE OR REPLACE FUNCTION cda14_private.prepara_sottoscrizioni(p_versione uuid,p_pdf bytea) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$ BEGIN RAISE EXCEPTION 'Procedura a due firme superata da G01'; END $f$;
CREATE OR REPLACE FUNCTION cda14_private.candidato_firmatario(p_versione uuid,p_ruolo text,p_pdf_sha256 text) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$ SELECT false $f$;
CREATE FUNCTION cda14_private.rappresenta_persona(p_persona uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 SELECT coalesce(public.account_corrente_abilitato() AND EXISTS(
 SELECT 1 FROM public.collegamenti_persone c JOIN public.persone p ON p.id=c.persona_id
 WHERE c.utente_id=auth.uid() AND c.persona_id=p_persona AND (c.relazione='titolare' OR (c.relazione='tutore' AND p.data_nascita BETWEEN ((now() AT TIME ZONE 'Europe/Rome')::date-interval '18 years'+interval '1 day')::date AND (now() AT TIME ZONE 'Europe/Rome')::date AND EXISTS(
 SELECT 1 FROM public.relazioni_tutori rt JOIN public.collegamenti_persone g ON g.persona_id=rt.tutore_id AND g.utente_id=auth.uid() AND g.relazione='titolare' WHERE rt.minore_id=p.id
 )))),false)
$f$;
CREATE OR REPLACE FUNCTION cda14_private.titolo_consultazione_cda() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM public.qualifiche_associative q WHERE (q.ammessa_il<=(now() AT TIME ZONE 'Europe/Rome')::date OR (q.ammessa_il IS NULL AND q.origine='storica_documentata')) AND (q.cessata_il IS NULL OR q.cessata_il>(now() AT TIME ZONE 'Europe/Rome')::date) AND cda14_private.rappresenta_persona(q.persona_id))
$f$;
CREATE TABLE cda14_private.copie_consultabili_lab(
 versione_id uuid PRIMARY KEY REFERENCES cda14_private.piani_conferma_singola(versione_id),
 originale_sha256 text NOT NULL CHECK(originale_sha256 ~ '^[0-9a-f]{64}$'),
 copia_sha256 text NOT NULL CHECK(copia_sha256 ~ '^[0-9a-f]{64}$'),
 oscuramenti boolean NOT NULL, motivazione text, stato text NOT NULL DEFAULT 'bloccato' CHECK(stato='bloccato'),
 CHECK((NOT oscuramenti AND copia_sha256=originale_sha256 AND motivazione IS NULL) OR (oscuramenti AND copia_sha256<>originale_sha256 AND nullif(btrim(motivazione),'') IS NOT NULL))
);
CREATE FUNCTION cda14_private.prepara_copia_consultabile(p_versione uuid,p_bytes bytea,p_oscuramenti boolean,p_motivo text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE h text; o text;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(1404,1);
 IF p_bytes IS NULL OR octet_length(p_bytes) NOT BETWEEN 1 AND 10485760 THEN RAISE EXCEPTION 'Copia non valida'; END IF;
 SELECT p.pdf_sha256 INTO STRICT o FROM cda14_private.piani_conferma_singola p JOIN cda14_private.documenti_versioni v ON v.id=p.versione_id WHERE p.versione_id=p_versione AND v.stato='verificata_lab' AND NOT EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione);
 h:=encode(sha256(p_bytes),'hex');
 INSERT INTO cda14_private.copie_consultabili_lab VALUES(p_versione,o,h,p_oscuramenti,p_motivo,'bloccato') ON CONFLICT DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM cda14_private.copie_consultabili_lab c WHERE c.versione_id=p_versione AND (c.originale_sha256,c.copia_sha256,c.oscuramenti,c.motivazione) IS NOT DISTINCT FROM (o,h,p_oscuramenti,p_motivo)) THEN RAISE EXCEPTION 'Copia incompatibile'; END IF;
END $f$;
ALTER TABLE cda14_private.piani_conferma_singola ENABLE ROW LEVEL SECURITY;
ALTER TABLE cda14_private.copie_consultabili_lab ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER cda14_arresto_h3 BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.piani_conferma_singola FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_h3 BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.copie_consultabili_lab FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
REVOKE ALL ON cda14_private.piani_conferma_singola,cda14_private.copie_consultabili_lab FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION cda14_private.prepara_conferma_singola(uuid,bytea),cda14_private.candidato_conferma_singola(uuid,text),cda14_private.puo_confermare_ufficialmente(uuid,text),cda14_private.rappresenta_persona(uuid),cda14_private.prepara_copia_consultabile(uuid,bytea,boolean,text) FROM PUBLIC,anon,authenticated,service_role;

-- 20261201150542 lab_cda_h3_ricorsi_morosita_mandati
CREATE TABLE cda14_private.ricorsi_ammissione(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), esito_id uuid NOT NULL UNIQUE REFERENCES public.cda_esiti_domande(id),
 presentato_da uuid NOT NULL REFERENCES auth.users(id), canale text NOT NULL CHECK(canale IN ('online','scritto')),
 testo text NOT NULL CHECK(length(btrim(testo)) BETWEEN 1 AND 10000), documento_ref text,
 presentato_il timestamptz NOT NULL DEFAULT now(), decisione text CHECK(decisione IN ('accolto','respinto')),
 atto_assemblea_ref text, data_assemblea date, registrato_da uuid REFERENCES auth.users(id),
 CHECK((decisione IS NULL AND atto_assemblea_ref IS NULL AND data_assemblea IS NULL AND registrato_da IS NULL) OR (decisione IS NOT NULL AND nullif(btrim(atto_assemblea_ref),'') IS NOT NULL AND data_assemblea IS NOT NULL AND registrato_da IS NOT NULL)),
 CHECK(canale<>'scritto' OR nullif(btrim(documento_ref),'') IS NOT NULL)
);
CREATE FUNCTION cda14_private.registra_ricorso(p_esito uuid,p_canale text,p_testo text,p_ref text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE e public.cda_esiti_domande%ROWTYPE; v uuid;
BEGIN
 PERFORM public.blocco_tess_p321();
 SELECT * INTO STRICT e FROM public.cda_esiti_domande WHERE id=p_esito;
 IF e.esito<>'respinta' OR NOT coalesce(public.account_corrente_abilitato(),false) OR auth.uid() IS NULL OR NOT coalesce((p_canale='online' AND cda14_private.rappresenta_persona(e.persona_id)) OR (p_canale='scritto' AND public.is_staff()),false) THEN RAISE EXCEPTION 'Ricorso non autorizzato' USING ERRCODE='42501'; END IF;
 INSERT INTO cda14_private.ricorsi_ammissione(esito_id,presentato_da,canale,testo,documento_ref) VALUES(p_esito,auth.uid(),p_canale,p_testo,p_ref) RETURNING id INTO v;
 RETURN v;
END $f$;
CREATE FUNCTION cda14_private.registra_esito_ricorso(p_id uuid,p_decisione text,p_data date,p_ref text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff() AND public.account_corrente_abilitato(),false) THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 PERFORM public.blocco_tess_p321();
 UPDATE cda14_private.ricorsi_ammissione SET decisione=p_decisione,data_assemblea=p_data,atto_assemblea_ref=p_ref,registrato_da=auth.uid() WHERE id=p_id AND decisione IS NULL AND p_decisione IN ('accolto','respinto') AND p_data BETWEEN (presentato_il AT TIME ZONE 'Europe/Rome')::date AND (now() AT TIME ZONE 'Europe/Rome')::date AND nullif(btrim(p_ref),'') IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Esito non registrabile'; END IF;
END $f$;
CREATE VIEW cda14_private.rigetti_da_comunicare WITH (security_invoker=true) AS SELECT e.id esito_id,e.persona_id,e.richiesta_id FROM public.cda_esiti_domande e WHERE e.esito='respinta' AND nullif(btrim(e.motivazione),'') IS NOT NULL;
CREATE FUNCTION cda14_private.leggi_rigetto(p_id uuid) RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 SELECT e.motivazione FROM public.cda_esiti_domande e WHERE e.id=p_id AND e.esito='respinta' AND cda14_private.rappresenta_persona(e.persona_id)
$f$;
CREATE VIEW cda14_private.morosita_da_segnalare WITH (security_invoker=true) AS
 SELECT s.id quota_id,s.persona_id,s.scadenza,s.residuo,q.id qualifica_id FROM public.saldi_quote s JOIN public.qualifiche_associative q ON q.persona_id=s.persona_id
 WHERE s.residuo>0 AND s.scadenza IS NOT NULL AND (now() AT TIME ZONE 'Europe/Rome')::date>(s.scadenza+interval '2 months')::date AND q.cessata_il IS NULL AND (q.ammessa_il<=(now() AT TIME ZONE 'Europe/Rome')::date OR (q.ammessa_il IS NULL AND q.origine='storica_documentata'));
CREATE TABLE cda14_private.avvisi_morosita(
 quota_id uuid NOT NULL REFERENCES public.quote_associative(id), scadenza date NOT NULL, qualifica_id uuid NOT NULL REFERENCES public.qualifiche_associative(id),
 destinatario uuid NOT NULL REFERENCES auth.users(id), residuo numeric(12,2) NOT NULL CHECK(residuo>0), rilevato_il timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(quota_id,scadenza,destinatario)
);
CREATE FUNCTION cda14_private.prepara_avvisi_morosita() RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE n integer;
BEGIN
 PERFORM public.blocco_tess_p321();
 INSERT INTO cda14_private.avvisi_morosita(quota_id,scadenza,qualifica_id,destinatario,residuo)
 SELECT m.quota_id,m.scadenza,m.qualifica_id,u.id,m.residuo FROM cda14_private.morosita_da_segnalare m CROSS JOIN auth.users u
 WHERE u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now()) AND EXISTS(
 SELECT 1 FROM public.ruoli_utente r WHERE r.utente_id=u.id AND (
 r.ruolo IN ('amministratore','segreteria') OR
 (r.ruolo='consigliere_cda' AND EXISTS(
 SELECT 1 FROM public.collegamenti_persone cp JOIN public.cda_mandati md ON md.persona_id=cp.persona_id
 WHERE cp.utente_id=u.id AND cp.relazione='titolare' AND md.dal<=(now() AT TIME ZONE 'Europe/Rome')::date AND md.al>=(now() AT TIME ZONE 'Europe/Rome')::date AND md.cessato_il IS NULL
 ))
 )) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $f$;
CREATE VIEW cda14_private.avvisi_mandati WITH (security_invoker=true) AS SELECT id mandato_id,persona_id,al, CASE WHEN al<(now() AT TIME ZONE 'Europe/Rome')::date THEN 'scaduto' ELSE 'in_scadenza' END tipo FROM public.cda_mandati WHERE cessato_il IS NULL AND al<=(now() AT TIME ZONE 'Europe/Rome')::date+30;
CREATE VIEW cda14_private.avvisi_assenze WITH (security_invoker=true) AS
 WITH ultime AS (SELECT p.mandato_id,p.persona_id,p.presenza,row_number() OVER(PARTITION BY p.mandato_id ORDER BY s.data_seduta DESC,s.id DESC) rn FROM public.cda_presenze p JOIN public.cda_sedute s ON s.id=p.seduta_id WHERE s.stato='conclusa' AND p.mandato_id IS NOT NULL)
 SELECT mandato_id,persona_id FROM ultime WHERE rn<=3 GROUP BY mandato_id,persona_id HAVING count(*)=3 AND bool_and(presenza='assente');
ALTER TABLE cda14_private.ricorsi_ammissione ENABLE ROW LEVEL SECURITY;
ALTER TABLE cda14_private.avvisi_morosita ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER cda14_arresto_h3 BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.ricorsi_ammissione FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE TRIGGER cda14_arresto_h3 BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.avvisi_morosita FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
REVOKE ALL ON cda14_private.ricorsi_ammissione,cda14_private.avvisi_morosita,cda14_private.rigetti_da_comunicare,cda14_private.morosita_da_segnalare,cda14_private.avvisi_mandati,cda14_private.avvisi_assenze FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION cda14_private.registra_ricorso(uuid,text,text,text),cda14_private.registra_esito_ricorso(uuid,text,date,text),cda14_private.leggi_rigetto(uuid),cda14_private.prepara_avvisi_morosita() FROM PUBLIC,anon,authenticated,service_role;

-- 20261201150700 lab_cda_h3_code_riservate_e_assenze
CREATE TABLE cda14_private.avvisi_rigetto(
 esito_id uuid NOT NULL REFERENCES public.cda_esiti_domande(id),
 destinatario uuid NOT NULL REFERENCES auth.users(id),
 predisposto_il timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(esito_id,destinatario)
);
ALTER TABLE cda14_private.avvisi_rigetto ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER cda14_arresto_h3 BEFORE INSERT OR UPDATE OR DELETE ON cda14_private.avvisi_rigetto FOR EACH STATEMENT EXECUTE FUNCTION cda14_private.verifica_scrittura_lab();
CREATE FUNCTION cda14_private.prepara_avvisi_rigetto() RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE n integer;
BEGIN
 PERFORM public.blocco_tess_p321();
 INSERT INTO cda14_private.avvisi_rigetto(esito_id,destinatario)
 SELECT DISTINCT e.esito_id,u.id FROM cda14_private.rigetti_da_comunicare e
 JOIN public.persone p ON p.id=e.persona_id
 JOIN public.collegamenti_persone c ON c.persona_id=p.id
 JOIN auth.users u ON u.id=c.utente_id
 WHERE u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND (c.relazione='titolare' OR (c.relazione='tutore' AND p.data_nascita>((now() AT TIME ZONE 'Europe/Rome')::date-interval '18 years')::date AND p.data_nascita<=(now() AT TIME ZONE 'Europe/Rome')::date AND EXISTS(
 SELECT 1 FROM public.relazioni_tutori rt JOIN public.collegamenti_persone g ON g.persona_id=rt.tutore_id AND g.utente_id=u.id AND g.relazione='titolare' WHERE rt.minore_id=p.id)))
 ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $f$;
CREATE VIEW cda14_private.avvisi_morosita_correnti WITH (security_invoker=true) AS
 SELECT a.quota_id,a.scadenza,a.qualifica_id,a.destinatario,m.residuo,a.rilevato_il
 FROM cda14_private.avvisi_morosita a JOIN cda14_private.morosita_da_segnalare m ON (m.quota_id,m.scadenza,m.qualifica_id)=(a.quota_id,a.scadenza,a.qualifica_id)
 JOIN auth.users u ON u.id=a.destinatario
 WHERE u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND EXISTS(SELECT 1 FROM public.ruoli_utente r WHERE r.utente_id=u.id AND (r.ruolo IN ('amministratore','segreteria') OR (r.ruolo='consigliere_cda' AND EXISTS(
 SELECT 1 FROM public.collegamenti_persone cp JOIN public.cda_mandati md ON md.persona_id=cp.persona_id WHERE cp.utente_id=u.id AND cp.relazione='titolare' AND md.dal<=(now() AT TIME ZONE 'Europe/Rome')::date AND md.al>=(now() AT TIME ZONE 'Europe/Rome')::date AND md.cessato_il IS NULL))));
-- Compare all completed sessions in the mandate, not just those with a recorded presence.
CREATE OR REPLACE VIEW cda14_private.avvisi_assenze WITH (security_invoker=true) AS
 WITH ultime AS (
 SELECT m.id mandato_id,m.persona_id,p.presenza,row_number() OVER(PARTITION BY m.id ORDER BY s.data_seduta DESC,s.id DESC) rn
 FROM public.cda_mandati m JOIN public.cda_sedute s ON s.stato='conclusa' AND s.data_seduta BETWEEN m.dal AND m.al AND s.data_seduta<=(now() AT TIME ZONE 'Europe/Rome')::date AND (m.cessato_il IS NULL OR s.data_seduta<m.cessato_il)
 LEFT JOIN public.cda_presenze p ON p.seduta_id=s.id AND p.mandato_id=m.id AND p.persona_id=m.persona_id
 WHERE m.cessato_il IS NULL AND m.dal<=(now() AT TIME ZONE 'Europe/Rome')::date AND m.al>=(now() AT TIME ZONE 'Europe/Rome')::date
 ) SELECT mandato_id,persona_id FROM ultime WHERE rn<=3 GROUP BY mandato_id,persona_id HAVING count(*)=3 AND count(*) FILTER(WHERE presenza='assente')=3;
REVOKE ALL ON cda14_private.avvisi_rigetto,cda14_private.avvisi_morosita_correnti FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION cda14_private.prepara_avvisi_rigetto() FROM PUBLIC,anon,authenticated,service_role;

-- 20261201151224 lab_cda_h4_gateway_privato_sessione
CREATE FUNCTION cda14_private.gateway_h4(p_actor uuid,p_session uuid,p_op text,p_args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE staff boolean; board boolean; pgno integer; skiprows integer; lim integer:=25; rows jsonb; n integer; a integer; j jsonb;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR NOT EXISTS(
  SELECT 1 FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
  WHERE s.id=p_session AND s.user_id=p_actor AND (s.not_after IS NULL OR s.not_after>now()) AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
  AND NOT EXISTS(SELECT 1 FROM public.eliminazioni_account_pendenti e WHERE e.utente_id=p_actor)
 ) THEN RAISE EXCEPTION 'Sessione CdA non valida' USING ERRCODE='42501'; END IF;
 PERFORM set_config('request.jwt.claim.sub',p_actor::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'session_id',p_session,'role','authenticated')::text,true);
 IF NOT public.account_corrente_abilitato() THEN RAISE EXCEPTION 'Account non abilitato' USING ERRCODE='42501'; END IF;
 staff:=public.is_staff();
 board:=staff OR EXISTS(SELECT 1 FROM public.ruoli_utente r JOIN public.collegamenti_persone c ON c.utente_id=r.utente_id AND c.relazione='titolare' JOIN public.cda_mandati m ON m.persona_id=c.persona_id
 WHERE r.utente_id=p_actor AND r.ruolo='consigliere_cda' AND m.dal<=(now() AT TIME ZONE 'Europe/Rome')::date AND m.al>=(now() AT TIME ZONE 'Europe/Rome')::date AND m.cessato_il IS NULL);
 IF jsonb_typeof(p_args) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Argomenti non validi'; END IF;
 pgno:=coalesce((p_args->>'page')::integer,1);
 IF pgno NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Pagina non valida'; END IF;
 skiprows:=(pgno-1)*lim;
 CASE p_op
 WHEN 'scope' THEN
  RETURN jsonb_build_object('staff',staff,'board',board,'associato',cda14_private.titolo_consultazione_cda(),'conferma_ufficiale',false,'pubblicazione',false);
 WHEN 'conferme' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT p.versione_id,v.versione,s.data_seduta,p.conferme_richieste,p.mfa_aggiuntiva,cda14_private.candidato_conferma_singola(p.versione_id,p.pdf_sha256) candidato,p.stato
   FROM cda14_private.piani_conferma_singola p JOIN cda14_private.documenti_versioni v ON v.id=p.versione_id JOIN public.cda_sedute s ON s.id=v.seduta_id
   WHERE (staff OR cda14_private.candidato_conferma_singola(p.versione_id,p.pdf_sha256)) AND NOT EXISTS(SELECT 1 FROM cda14_private.documenti_versioni x WHERE x.seduta_id=v.seduta_id AND x.versione>v.versione)
   ORDER BY s.data_seduta DESC,p.versione_id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'rigetti' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT e.id esito_id,d.data_delibera,e.motivazione,r.id ricorso_id,r.decisione,EXISTS(SELECT 1 FROM cda14_private.avvisi_rigetto a WHERE a.esito_id=e.id AND a.destinatario=p_actor) avviso_predisposto
   FROM public.cda_esiti_domande e JOIN public.cda_deliberazioni d ON d.id=e.delibera_id LEFT JOIN cda14_private.ricorsi_ammissione r ON r.esito_id=e.id
   WHERE e.esito='respinta' AND cda14_private.rappresenta_persona(e.persona_id) ORDER BY d.data_delibera DESC,e.id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'morosita' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT a.quota_id,p.nome,p.cognome,a.scadenza,a.residuo,a.rilevato_il
   FROM cda14_private.avvisi_morosita_correnti a JOIN public.qualifiche_associative q ON q.id=a.qualifica_id JOIN public.persone p ON p.id=q.persona_id
   WHERE a.destinatario=p_actor AND board ORDER BY a.scadenza,a.quota_id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'mandati' THEN
  IF NOT board THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT m.id,p.nome,p.cognome,m.dal,m.al,m.cessato_il,m.atto_nomina_ref,
    EXISTS(SELECT 1 FROM cda14_private.avvisi_mandati a WHERE a.mandato_id=m.id) avviso_scadenza,
    EXISTS(SELECT 1 FROM cda14_private.avvisi_assenze a WHERE a.mandato_id=m.id) avviso_assenze
   FROM public.cda_mandati m JOIN public.persone p ON p.id=m.persona_id ORDER BY m.dal DESC,m.id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'ricorsi_staff' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT r.id,r.esito_id,p.nome,p.cognome,r.canale,r.testo,r.presentato_il,r.decisione,r.data_assemblea,r.atto_assemblea_ref
   FROM cda14_private.ricorsi_ammissione r JOIN public.cda_esiti_domande e ON e.id=r.esito_id JOIN public.persone p ON p.id=e.persona_id
   ORDER BY r.presentato_il DESC,r.id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'rigetti_staff' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT e.id esito_id,p.nome,p.cognome,d.data_delibera
   FROM public.cda_esiti_domande e JOIN public.persone p ON p.id=e.persona_id JOIN public.cda_deliberazioni d ON d.id=e.delibera_id
   WHERE e.esito='respinta' AND NOT EXISTS(SELECT 1 FROM cda14_private.ricorsi_ammissione r WHERE r.esito_id=e.id)
   ORDER BY d.data_delibera DESC,e.id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'sedute' THEN
  IF NOT board THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO rows FROM (
   SELECT s.id,s.data_seduta,s.stato,s.numero_progressivo,s.anno,
   (SELECT count(*) FROM public.cda_mandati m WHERE s.data_seduta BETWEEN m.dal AND m.al AND (m.cessato_il IS NULL OR m.cessato_il>s.data_seduta)) in_carica,
   (SELECT count(*) FROM public.cda_presenze p WHERE p.seduta_id=s.id AND p.presenza='presente' AND p.diritto_voto) presenti,
   a.ordinaria_autorizzata
   FROM public.cda_sedute s LEFT JOIN public.cda_assetti_seduta a ON a.seduta_id=s.id ORDER BY s.data_seduta DESC,s.id OFFSET skiprows LIMIT lim+1
  ) x;
 WHEN 'prepara_avvisi' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  n:=cda14_private.prepara_avvisi_morosita(); a:=cda14_private.prepara_avvisi_rigetto();
  RETURN jsonb_build_object('morosita',n,'rigetti',a,'consegna_esterna',false);
 WHEN 'ricorso_online' THEN
  RETURN jsonb_build_object('id',cda14_private.registra_ricorso((p_args->>'esito_id')::uuid,'online',p_args->>'testo'));
 WHEN 'ricorso_scritto' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('id',cda14_private.registra_ricorso((p_args->>'esito_id')::uuid,'scritto',p_args->>'testo',p_args->>'documento_ref'));
 WHEN 'esito_ricorso' THEN
  IF NOT staff THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  PERFORM cda14_private.registra_esito_ricorso((p_args->>'id')::uuid,p_args->>'decisione',(p_args->>'data_assemblea')::date,p_args->>'atto_ref');
  RETURN jsonb_build_object('registrato',true,'ammissione_automatica',false);
 ELSE RAISE EXCEPTION 'Operazione non autorizzata' USING ERRCODE='42501';
 END CASE;
 RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(value ORDER BY ord) FROM jsonb_array_elements(rows) WITH ORDINALITY t(value,ord) WHERE ord<=lim),'[]'),'more',jsonb_array_length(rows)>lim,'page',pgno);
END $f$;
REVOKE ALL ON FUNCTION cda14_private.gateway_h4(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
