-- Isolated candidate: preserve original payment rules and idempotent retries.
-- New token + same debt, date, method and amount requires deliberate confirmation.
BEGIN;
ALTER FUNCTION public.registra_pagamento_guidato(uuid,uuid,uuid,numeric,date,text,text,text,uuid)
 RENAME TO registra_pagamento_guidato_interno_p0;
REVOKE ALL ON FUNCTION public.registra_pagamento_guidato_interno_p0(uuid,uuid,uuid,numeric,date,text,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.registra_pagamento_verificato(
 p_persona uuid,p_quota uuid,p_addebito uuid,p_importo numeric,p_data date,p_metodo text,
 p_riferimento text,p_note text,p_richiesta_id uuid,p_distinto boolean
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) THEN
  RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501';
 END IF;
 -- Lock the same debt as the original function, before checking similarity.
 IF p_quota IS NOT NULL AND p_addebito IS NULL THEN
  PERFORM 1 FROM public.quote_associative WHERE id=p_quota AND persona_id=p_persona FOR UPDATE;
 ELSIF p_addebito IS NOT NULL AND p_quota IS NULL THEN
  PERFORM 1 FROM public.addebiti_corsi a JOIN public.iscrizioni_corsi i ON i.id=a.iscrizione_id
  WHERE a.id=p_addebito AND i.persona_id=p_persona FOR UPDATE OF a;
 ELSE RAISE EXCEPTION 'Dati del pagamento non validi' USING ERRCODE='P3403';
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'Debito non associato alla persona' USING ERRCODE='P3403'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.pagamenti WHERE idempotency_key=p_richiesta_id)
 AND EXISTS(SELECT 1 FROM public.pagamenti
   WHERE persona_id=p_persona AND quota_id IS NOT DISTINCT FROM p_quota
    AND addebito_corso_id IS NOT DISTINCT FROM p_addebito
    AND importo=p_importo AND data_pagamento=p_data AND metodo=p_metodo)
 AND p_distinto IS NOT TRUE THEN
  RAISE EXCEPTION 'Versamento simile: verifica lo storico' USING ERRCODE='P3511';
 END IF;
 RETURN public.registra_pagamento_guidato_interno_p0(p_persona,p_quota,p_addebito,p_importo,p_data,p_metodo,p_riferimento,p_note,p_richiesta_id);
END $$;
CREATE FUNCTION public.registra_pagamento_guidato(
 p_persona uuid,p_quota uuid,p_addebito uuid,p_importo numeric,p_data date,p_metodo text,
 p_riferimento text,p_note text,p_richiesta_id uuid
) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT public.registra_pagamento_verificato(p_persona,p_quota,p_addebito,p_importo,p_data,p_metodo,p_riferimento,p_note,p_richiesta_id,false);
$$;
REVOKE ALL ON FUNCTION public.registra_pagamento_verificato(uuid,uuid,uuid,numeric,date,text,text,text,uuid,boolean) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.registra_pagamento_guidato(uuid,uuid,uuid,numeric,date,text,text,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.registra_pagamento_verificato(uuid,uuid,uuid,numeric,date,text,text,text,uuid,boolean) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.registra_pagamento_guidato(uuid,uuid,uuid,numeric,date,text,text,text,uuid) TO authenticated,service_role;
-- Direct client DML must never precede the RLS/financial validation path.
-- Guided payments and administrative correction run as SECURITY DEFINER.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pagamenti FROM anon, authenticated;

COMMIT;
-- A distinct real payment can be recorded only with additional attestation.
-- Never use amount/date as an unconditional unique key.
