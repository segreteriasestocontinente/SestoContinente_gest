-- SEMPL002/003 additive candidate: one atomic decision, existing reviewed business functions.
CREATE TABLE sempl_a_private.decisioni_domanda (
 operatore_id uuid NOT NULL, richiesta_id uuid NOT NULL, pratica_id uuid NOT NULL,
 impronta bytea NOT NULL, esito jsonb NOT NULL,
 registrata_il timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
 PRIMARY KEY(operatore_id,richiesta_id)
);
ALTER TABLE sempl_a_private.decisioni_domanda ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE sempl_a_private.decisioni_domanda FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION sempl_a_private.decidi_domanda(p_id uuid,p_stato text,p_modificato timestamptz,p_esito text,p_messaggio text,p_nota text,p_conferma boolean,p_persona uuid,p_richiesta uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); r public.richieste%ROWTYPE; a public.adesioni%ROWTYPE; season uuid; fingerprint bytea; receipt sempl_a_private.decisioni_domanda%ROWTYPE; result jsonb;
BEGIN
 IF actor IS NULL OR NOT coalesce(public.is_staff(),false) THEN RAISE EXCEPTION 'Accesso negato' USING ERRCODE='42501'; END IF;
 IF p_id IS NULL OR p_richiesta IS NULL OR p_modificato IS NULL OR p_stato IS NULL OR p_stato NOT IN ('inviata','in_verifica') OR p_esito IS NULL OR p_esito NOT IN ('approvata','integrazione','respinta') OR (p_persona IS NOT NULL AND p_esito<>'approvata') THEN RAISE EXCEPTION 'Esito non riconosciuto'; END IF;
 PERFORM 1 FROM auth.users WHERE id=actor AND deleted_at IS NULL AND (banned_until IS NULL OR banned_until<=pg_catalog.now()) FOR SHARE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'Accesso negato' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.ruoli_utente WHERE utente_id=actor AND ruolo IN ('amministratore','segreteria') FOR SHARE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'Accesso negato' USING ERRCODE='42501'; END IF;
 fingerprint:=pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(p_id,p_stato,p_modificato,p_esito,p_messaggio,p_nota,p_conferma,p_persona)::text,'UTF8'));
 -- Serializes the existing decision and old clients on the authoritative request row.
 SELECT * INTO r FROM public.richieste WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Domanda non disponibile' USING ERRCODE='P3920'; END IF;
 SELECT * INTO receipt FROM sempl_a_private.decisioni_domanda WHERE operatore_id=actor AND richiesta_id=p_richiesta;
 IF FOUND THEN
  IF receipt.pratica_id IS DISTINCT FROM p_id OR receipt.impronta IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'Richiesta già utilizzata' USING ERRCODE='P3921'; END IF;
  RETURN receipt.esito;
 END IF;
 IF r.stato::text IS DISTINCT FROM p_stato OR r.modificato_il IS DISTINCT FROM p_modificato OR r.persona_id IS NOT NULL THEN RAISE EXCEPTION 'Domanda cambiata' USING ERRCODE='P3920'; END IF;
 IF p_esito='approvata' THEN
  IF p_conferma IS DISTINCT FROM true THEN RAISE EXCEPTION 'Confermare le verifiche preliminari'; END IF;
  IF r.presa_visione IS DISTINCT FROM true OR r.flag_statuto IS DISTINCT FROM true OR r.flag_privacy IS DISTINCT FROM true OR nullif(btrim(r.versione_statuto),'') IS NULL OR nullif(btrim(r.versione_privacy),'') IS NULL OR r.versione_statuto='DA_CONFIGURARE' OR r.versione_privacy='DA_CONFIGURARE' THEN RAISE EXCEPTION 'Presa visione mancante'; END IF;
  -- Freeze season selection during both legacy approval and receipt construction.
  LOCK TABLE public.stagioni IN SHARE MODE NOWAIT;
  IF (SELECT count(*) FROM public.stagioni WHERE attiva)<>1 THEN RAISE EXCEPTION 'Configurare una stagione attiva'; END IF;
  SELECT id INTO season FROM public.stagioni WHERE attiva;
 END IF;
 IF NOT coalesce(public.is_staff(),false) THEN RAISE EXCEPTION 'Accesso negato' USING ERRCODE='42501'; END IF;
 IF r.stato='inviata' THEN PERFORM public.prendi_in_carico(p_id); END IF;
 IF p_esito='approvata' AND p_persona IS NOT NULL THEN
  PERFORM public.collega_anagrafica_e_approva(p_id,p_persona,p_conferma,'Conferma esplicita delle verifiche e del collegamento tramite checkbox.');
 ELSE
  PERFORM public.valuta_domanda(p_id,p_esito,p_messaggio,p_nota,p_conferma);
 END IF;
 SELECT * INTO STRICT r FROM public.richieste WHERE id=p_id;
 IF r.stato::text IS DISTINCT FROM (CASE WHEN p_esito='integrazione' THEN 'integrazione_richiesta' ELSE p_esito END) THEN RAISE EXCEPTION 'Esito non verificabile' USING ERRCODE='P3920'; END IF;
 IF p_esito='approvata' THEN
  IF r.persona_id IS NULL OR (p_persona IS NOT NULL AND r.persona_id<>p_persona) THEN RAISE EXCEPTION 'Esito non verificabile' USING ERRCODE='P3920'; END IF;
  SELECT * INTO STRICT a FROM public.adesioni WHERE persona_id=r.persona_id AND stagione_id=season;
 END IF;
 result:=pg_catalog.jsonb_build_object('id',r.id,'stato',r.stato,'persona_id',r.persona_id,'adesione_id',a.id,'stagione_id',a.stagione_id);
 INSERT INTO sempl_a_private.decisioni_domanda(operatore_id,richiesta_id,pratica_id,impronta,esito) VALUES(actor,p_richiesta,p_id,fingerprint,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION sempl_a_private.decidi_domanda(uuid,text,timestamptz,text,text,text,boolean,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION sempl_a_private.decidi_domanda(uuid,text,timestamptz,text,text,text,boolean,uuid,uuid) TO authenticated;
CREATE FUNCTION public.decidi_domanda_sempl(p_id uuid,p_stato text,p_modificato timestamptz,p_esito text,p_messaggio text,p_nota text,p_conferma boolean,p_persona uuid,p_richiesta uuid)
 RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT sempl_a_private.decidi_domanda(p_id,p_stato,p_modificato,p_esito,p_messaggio,p_nota,p_conferma,p_persona,p_richiesta);
$$;
REVOKE ALL ON FUNCTION public.decidi_domanda_sempl(uuid,text,timestamptz,text,text,text,boolean,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.decidi_domanda_sempl(uuid,text,timestamptz,text,text,text,boolean,uuid,uuid) TO authenticated;
