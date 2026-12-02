BEGIN;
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
COMMIT;