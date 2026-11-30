-- CONT-016 candidate, isolated laboratory only. Existing RPC and grants remain unchanged.
BEGIN;
CREATE FUNCTION public.area_soci_salva_evento_cas(p_id uuid,p_titolo text,p_destinazione text,p_descrizione text,p_dal date,p_al date,p_costo numeric,p_posti integer,p_stato text,p_atteso jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_evento public.eventi_soci%ROWTYPE; v_snapshot jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT (coalesce(public.is_staff(),false) OR coalesce(public.is_instructor(),false)) OR p_id IS NULL THEN
  RAISE EXCEPTION 'Accesso negato' USING ERRCODE='42501';
 END IF;
 IF NOT coalesce(public.area_soci_gestisce_evento(p_id),false) THEN RAISE EXCEPTION 'Accesso negato' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_evento FROM public.eventi_soci WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR NOT coalesce(public.area_soci_gestisce_evento(p_id),false) THEN RAISE EXCEPTION 'Accesso negato' USING ERRCODE='42501'; END IF;
 v_snapshot:=pg_catalog.jsonb_build_object('titolo',v_evento.titolo,'destinazione',v_evento.destinazione,'descrizione',v_evento.descrizione,'dal',v_evento.dal,'al',v_evento.al,'costo',v_evento.costo,'posti',v_evento.posti,'stato',v_evento.stato);
 IF p_atteso IS DISTINCT FROM v_snapshot THEN RAISE EXCEPTION 'Evento modificato da un altro operatore' USING ERRCODE='P3810'; END IF;
 -- The original function executes its existing rules and updates under this same row lock.
 RETURN public.area_soci_salva_evento(p_id,p_titolo,p_destinazione,p_descrizione,p_dal,p_al,p_costo,p_posti,p_stato);
END $$;
REVOKE ALL ON FUNCTION public.area_soci_salva_evento_cas(uuid,text,text,text,date,date,numeric,integer,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.area_soci_salva_evento_cas(uuid,text,text,text,date,date,numeric,integer,text,jsonb) TO authenticated;
COMMIT;
