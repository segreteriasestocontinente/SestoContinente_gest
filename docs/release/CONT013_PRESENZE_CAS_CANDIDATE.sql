-- CONT-013: isolated candidate, not a release migration.
BEGIN;
CREATE FUNCTION public.salva_presenze_confrontate(p_lezione uuid,p_righe jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE r jsonb; v_person uuid; v_id uuid; v_expected boolean; v_desired boolean; v_note_expected text; v_note text; v_change_note boolean; v_count integer; v_total integer:=0; v_edizione uuid;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.account_corrente_abilitato(),false) THEN RAISE EXCEPTION 'Permessi insufficienti' USING ERRCODE='42501'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(321,3701);
 SELECT edizione_id INTO v_edizione FROM public.lezioni WHERE id=p_lezione AND annullata_il IS NULL;
 IF NOT FOUND OR NOT (coalesce(public.is_staff(),false) OR (coalesce(public.is_instructor(),false) AND coalesce(public.insegna_edizione(v_edizione),false))) THEN RAISE EXCEPTION 'Registro non autorizzato' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_righe) IS DISTINCT FROM 'array' OR jsonb_array_length(p_righe) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Righe non valide' USING ERRCODE='22023'; END IF;
 IF (SELECT count(DISTINCT x->>'persona_id') FROM jsonb_array_elements(p_righe) x)<>jsonb_array_length(p_righe) THEN RAISE EXCEPTION 'Righe duplicate o non valide' USING ERRCODE='22023'; END IF;
 FOR r IN SELECT x FROM jsonb_array_elements(p_righe) x ORDER BY x->>'persona_id' LOOP
  IF jsonb_typeof(r->'attesa') IS DISTINCT FROM 'object' OR NOT ((r->'attesa') ?& ARRAY['id','presente','nota_didattica']) OR jsonb_typeof(r->'presente') IS DISTINCT FROM 'boolean' OR jsonb_typeof(r->'modifica_nota') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Valori non validi' USING ERRCODE='22023'; END IF;
  v_person:=(r->>'persona_id')::uuid; v_id:=(r->'attesa'->>'id')::uuid; v_expected:=(r->'attesa'->>'presente')::boolean;
  v_desired:=(r->>'presente')::boolean; v_note_expected:=r->'attesa'->>'nota_didattica'; v_note:=r->>'nota_didattica'; v_change_note:=(r->>'modifica_nota')::boolean;
  IF v_person IS NULL OR (v_id IS NULL AND (v_expected IS NOT NULL OR v_note_expected IS NOT NULL)) OR (v_change_note AND (v_note IS NULL OR length(v_note)>2000)) THEN RAISE EXCEPTION 'Valori non validi' USING ERRCODE='22023'; END IF;
  IF v_id IS NULL THEN
   INSERT INTO public.presenze(lezione_id,persona_id,presente,nota_didattica) VALUES(p_lezione,v_person,v_desired,CASE WHEN v_change_note THEN v_note ELSE NULL END)
   ON CONFLICT(lezione_id,persona_id) DO NOTHING;
  ELSE
   UPDATE public.presenze SET presente=v_desired,nota_didattica=CASE WHEN v_change_note THEN v_note ELSE nota_didattica END
   WHERE id=v_id AND lezione_id=p_lezione AND persona_id=v_person AND presente IS NOT DISTINCT FROM v_expected
    AND (NOT v_change_note OR nota_didattica IS NOT DISTINCT FROM v_note_expected);
  END IF;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count<>1 THEN RAISE EXCEPTION 'Registro modificato da un altro operatore' USING ERRCODE='P3810'; END IF;
  v_total:=v_total+1;
 END LOOP;
 RETURN v_total;
END $$;
REVOKE ALL ON FUNCTION public.salva_presenze_confrontate(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.salva_presenze_confrontate(uuid,jsonb) TO authenticated;
COMMIT;
