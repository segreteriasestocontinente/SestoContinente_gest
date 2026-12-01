-- SEMPL-005/006 candidate: explicit current operations, no changes to CdA functions.
-- Existing direct staff authority is retained; new guided operations do not bypass the existing triggers.
CREATE TABLE sempl_a_private.transizioni_adesione (
 operatore_id uuid NOT NULL, richiesta_id uuid NOT NULL,
 tipo text NOT NULL CHECK(tipo IN ('attiva','riattiva','rinnovo','nuova_ammissione')),
 persona_id uuid NOT NULL, stagione_id uuid NOT NULL, adesione_id uuid NOT NULL,
 stato_prima text, stato_dopo text NOT NULL, revisione_prima integer, revisione_dopo integer NOT NULL,
 verbale_cda_id uuid, dati_attesi jsonb NOT NULL,
 registrata_il timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
 PRIMARY KEY(operatore_id,richiesta_id)
);
ALTER TABLE sempl_a_private.transizioni_adesione ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE sempl_a_private.transizioni_adesione FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION sempl_a_private.transizione_adesione(p_tipo text,p_persona uuid,p_stagione uuid,p_id uuid,p_revisione integer,p_conferma boolean,p_richiesta uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); a public.adesioni%ROWTYPE; s public.stagioni%ROWTYPE; old_state text; old_revision integer;
 prior_state text; expected_kind text; v_payload jsonb; receipt sempl_a_private.transizioni_adesione%ROWTYPE; link_id uuid;
BEGIN
 IF actor IS NULL OR NOT coalesce(public.is_staff(),false) THEN RAISE EXCEPTION 'Solo staff abilitato' USING ERRCODE='42501'; END IF;
 IF p_tipo IS NULL OR p_tipo NOT IN ('attiva','riattiva','rinnovo','nuova_ammissione') OR p_persona IS NULL OR p_stagione IS NULL OR p_richiesta IS NULL OR p_conferma IS DISTINCT FROM true
 OR (p_tipo IN ('attiva','riattiva') AND (p_id IS NULL OR p_revisione IS NULL OR p_revisione<1))
 OR (p_tipo IN ('rinnovo','nuova_ammissione') AND (p_id IS NOT NULL OR p_revisione IS NOT NULL)) THEN
  RAISE EXCEPTION 'Operazione non confermata o dati non validi' USING ERRCODE='P3910';
 END IF;
 PERFORM 1 FROM auth.users WHERE id=actor AND deleted_at IS NULL AND (banned_until IS NULL OR banned_until<=pg_catalog.now()) FOR SHARE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'Account non abilitato' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.ruoli_utente WHERE utente_id=actor AND ruolo IN ('amministratore','segreteria') FOR SHARE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ruolo non autorizzato' USING ERRCODE='42501'; END IF;
 v_payload:=pg_catalog.jsonb_build_object('tipo',p_tipo,'persona',p_persona,'stagione',p_stagione,'id',p_id,'revisione',p_revisione);
 SELECT * INTO receipt FROM sempl_a_private.transizioni_adesione WHERE operatore_id=actor AND richiesta_id=p_richiesta;
 IF FOUND THEN
  IF receipt.dati_attesi IS DISTINCT FROM v_payload THEN RAISE EXCEPTION 'Richiesta già utilizzata' USING ERRCODE='P3911'; END IF;
  RETURN pg_catalog.jsonb_build_object('id',receipt.adesione_id,'persona_id',receipt.persona_id,'stagione_id',receipt.stagione_id,'stato',receipt.stato_dopo,'revisione_sempl',receipt.revisione_dopo,'tipo',receipt.tipo,'ripetizione',true);
 END IF;
 IF NOT pg_catalog.pg_try_advisory_xact_lock(321,3701) THEN RAISE EXCEPTION 'Operazione concorrente' USING ERRCODE='55P03'; END IF;
 PERFORM 1 FROM public.persone WHERE id=p_persona FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'Anagrafica non verificabile' USING ERRCODE='P3910'; END IF;
 SELECT * INTO s FROM public.stagioni WHERE id=p_stagione FOR SHARE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'Stagione non verificabile' USING ERRCODE='P3910'; END IF;
 IF p_tipo IN ('attiva','riattiva') THEN
  SELECT * INTO a FROM public.adesioni WHERE id=p_id AND persona_id=p_persona AND stagione_id=p_stagione FOR UPDATE NOWAIT;
  IF NOT FOUND OR a.revisione_sempl IS DISTINCT FROM p_revisione OR a.stato::text IS DISTINCT FROM (CASE WHEN p_tipo='attiva' THEN 'da_perfezionare' ELSE 'sospesa' END) THEN
   RAISE EXCEPTION 'Adesione cambiata o transizione non consentita' USING ERRCODE='P3912';
  END IF;
  -- Do not take over a CdA workflow. No modification of CdA tables/functions.
  LOCK TABLE public.cda_adesioni IN SHARE MODE NOWAIT;
  SELECT verbale_id INTO link_id FROM public.cda_adesioni WHERE adesione_id=a.id;
  IF link_id IS NOT NULL AND link_id IS DISTINCT FROM a.verbale_cda_id THEN
   RAISE EXCEPTION 'Adesione in pratica CdA: usare la procedura del Consiglio' USING ERRCODE='P3913';
  END IF;
  IF a.verbale_cda_id IS NOT NULL THEN
   PERFORM 1 FROM public.cda_verbali WHERE id=a.verbale_cda_id AND stato='approvato' AND tipo IN ('Approvazione Adesioni Soci','Misto') FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'Delibera non valida o non approvata' USING ERRCODE='P3913'; END IF;
  END IF;
  old_state:=a.stato::text;old_revision:=a.revisione_sempl;
  IF NOT coalesce(public.is_staff(),false) THEN RAISE EXCEPTION 'Ruolo non autorizzato' USING ERRCODE='42501'; END IF;
  -- The existing approval date and verbale remain historical facts; event time is recorded separately.
  UPDATE public.adesioni SET stato='attiva' WHERE id=a.id AND revisione_sempl=p_revisione RETURNING * INTO a;
  IF NOT FOUND THEN RAISE EXCEPTION 'Adesione cambiata' USING ERRCODE='P3912'; END IF;
 ELSE
  IF s.attiva IS DISTINCT FROM true OR (SELECT count(*) FROM public.stagioni WHERE attiva)<>1 THEN RAISE EXCEPTION 'Stagione attiva non verificabile' USING ERRCODE='P3914'; END IF;
  IF EXISTS(SELECT 1 FROM public.adesioni WHERE persona_id=p_persona AND stagione_id=p_stagione) THEN RAISE EXCEPTION 'Adesione già esistente' USING ERRCODE='23505'; END IF;
  SELECT x.stato::text INTO prior_state FROM public.adesioni x JOIN public.stagioni xs ON xs.id=x.stagione_id
   WHERE x.persona_id=p_persona AND xs.al<s.dal ORDER BY xs.dal DESC,xs.al DESC,x.id LIMIT 1;
  expected_kind:=CASE WHEN prior_state='attiva' THEN 'rinnovo' ELSE 'nuova_ammissione' END;
  IF expected_kind IS DISTINCT FROM p_tipo THEN RAISE EXCEPTION 'Storico cambiato: ricontrollare il percorso' USING ERRCODE='P3912'; END IF;
  IF NOT coalesce(public.is_staff(),false) THEN RAISE EXCEPTION 'Ruolo non autorizzato' USING ERRCODE='42501'; END IF;
  INSERT INTO public.adesioni(persona_id,stagione_id,stato) VALUES(p_persona,p_stagione,'da_perfezionare') RETURNING * INTO a;
 END IF;
 INSERT INTO sempl_a_private.transizioni_adesione(operatore_id,richiesta_id,tipo,persona_id,stagione_id,adesione_id,stato_prima,stato_dopo,revisione_prima,revisione_dopo,verbale_cda_id,dati_attesi)
 VALUES(actor,p_richiesta,p_tipo,a.persona_id,a.stagione_id,a.id,old_state,a.stato::text,old_revision,a.revisione_sempl,a.verbale_cda_id,v_payload);
 RETURN pg_catalog.jsonb_build_object('id',a.id,'persona_id',a.persona_id,'stagione_id',a.stagione_id,'stato',a.stato,'revisione_sempl',a.revisione_sempl,'tipo',p_tipo,'ripetizione',false);
END $$;
REVOKE ALL ON FUNCTION sempl_a_private.transizione_adesione(text,uuid,uuid,uuid,integer,boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION sempl_a_private.transizione_adesione(text,uuid,uuid,uuid,integer,boolean,uuid) TO authenticated;
CREATE FUNCTION public.transizione_adesione_sempl(p_tipo text,p_persona uuid,p_stagione uuid,p_id uuid,p_revisione integer,p_conferma boolean,p_richiesta uuid)
 RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT sempl_a_private.transizione_adesione(p_tipo,p_persona,p_stagione,p_id,p_revisione,p_conferma,p_richiesta);
$$;
REVOKE ALL ON FUNCTION public.transizione_adesione_sempl(text,uuid,uuid,uuid,integer,boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.transizione_adesione_sempl(text,uuid,uuid,uuid,integer,boolean,uuid) TO authenticated;
