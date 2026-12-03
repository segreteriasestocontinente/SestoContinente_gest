-- Isolated QA only; not authorized for production.
BEGIN;
CREATE FUNCTION sesto_riserva_privata.blocchi_contesto_ux(i public.iscrizioni_corsi,p_data date,p_finale boolean) RETURNS text[]
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE e public.edizioni_corsi%ROWTYPE; r public.regole_riserva_corso%ROWTYPE; v public.verifiche_riserva_corso%ROWTYPE;
 d public.approvazioni_didattiche_riserva%ROWTYPE; b text[]:='{}'; oggi date:=(now() AT TIME ZONE 'Europe/Rome')::date;
 inizio date; riferimento date; nascita date; anni integer; valido boolean;
BEGIN
 SELECT * INTO e FROM public.edizioni_corsi WHERE id=i.edizione_id;
 IF NOT FOUND THEN RETURN ARRAY['dati_non_verificabili']; END IF;
 SELECT least(e.inizio,coalesce(min((l.inizio AT TIME ZONE 'Europe/Rome')::date),e.inizio)) INTO inizio
 FROM public.lezioni l WHERE l.edizione_id=e.id AND l.annullata_il IS NULL;
 riferimento:=coalesce(p_data,greatest(inizio,oggi));
 IF e.stato NOT IN ('programmato','attivo') AND NOT (p_finale AND e.stato='concluso') THEN b:=array_append(b,'corso_non_operativo'); END IF;
 IF e.direttore_id=i.persona_id OR EXISTS(SELECT 1 FROM public.assegnazioni_istruttori a WHERE a.edizione_id=e.id AND a.persona_id=i.persona_id)
 OR (EXISTS(SELECT 1 FROM public.qualifiche_istruttori q WHERE q.persona_id=i.persona_id) AND NOT EXISTS(SELECT 1 FROM public.deroghe_iscrizioni_corsi der WHERE der.iscrizione_id=i.id)) THEN b:=array_append(b,'incompatibilita_istruttore'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.adesioni a WHERE a.persona_id=i.persona_id AND a.stagione_id=e.stagione_id AND a.stato='attiva') THEN b:=array_append(b,'adesione'); END IF;
 SELECT * INTO r FROM public.regole_riserva_corso WHERE edizione_id=e.id;
 IF NOT FOUND THEN RETURN array_append(b,'regole_non_configurate'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.adesioni a JOIN public.tesseramenti t ON t.adesione_id=a.id JOIN public.enti_tesseramento_p321 ente ON ente.id=t.ente_id
  WHERE a.persona_id=i.persona_id AND a.stagione_id=e.stagione_id AND a.stato='attiva'
  AND t.ente_id=r.ente_id AND ente.attivo AND t.stato='attiva' AND t.emessa_il<=least(oggi,riferimento) AND t.scade_il>=riferimento AND NOT EXISTS(SELECT 1 FROM public.rinnovi_tessere_programmati rp WHERE rp.tessera_id=t.id AND rp.stato='applicato' AND rp.revisione_applicata=t.revisione AND rp.decorrenza_il>riferimento)
  AND (NOT t.numero_obbligatorio_snapshot OR nullif(btrim(t.numero_tessera),'') IS NOT NULL)) THEN b:=array_append(b,'tesseramento'); END IF;
 SELECT * INTO v FROM public.verifiche_riserva_corso WHERE iscrizione_id=i.id;
 SELECT * INTO d FROM public.approvazioni_didattiche_riserva WHERE iscrizione_id=i.id;
 SELECT data_nascita INTO nascita FROM public.persone WHERE id=i.persona_id;
 IF nascita IS NULL OR nascita>inizio THEN b:=array_append(b,'eta_non_verificata');
 ELSE
  anni:=extract(year FROM age(inizio,nascita))::integer;
  IF anni<r.eta_minima THEN b:=array_append(b,'eta_minima'); END IF;
  IF anni<18 AND (NOT coalesce(v.tutore_verificato,false) OR v.verificata_il<r.verificata_il OR NOT EXISTS(SELECT 1 FROM public.relazioni_tutori t WHERE t.minore_id=i.persona_id)) THEN b:=array_append(b,'tutore'); END IF;
 END IF;
 IF r.certificato_richiesto THEN
  SELECT c.idoneita_verificata AND c.esito_verifica='valido' AND c.rilasciato_il<=least(oggi,riferimento) AND c.scade_il>=riferimento
  INTO valido FROM public.certificati_medici c WHERE c.persona_id=i.persona_id AND c.documento_id IS NOT NULL ORDER BY c.creato_il DESC,c.id DESC LIMIT 1;
  IF NOT coalesce(valido,false) THEN b:=array_append(b,'certificato_medico'); END IF;
 END IF;
 IF cardinality(r.brevetti_ammessi)>0 AND NOT EXISTS(SELECT 1 FROM public.brevetti_allievi p WHERE p.persona_id=i.persona_id
  AND p.titolo=ANY(r.brevetti_ammessi) AND p.stato_verifica='verificato' AND p.ottenuto_il<=least(oggi,riferimento)
  AND (p.scade_il IS NULL OR p.scade_il>=riferimento) AND p.edizione_id IS DISTINCT FROM e.id) THEN b:=array_append(b,'brevetto_propedeutico'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.richieste q WHERE q.persona_id=i.persona_id AND q.stato::text='approvata'
  AND q.flag_privacy AND q.flag_statuto AND q.data_accettazione IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM public.provenienza_accettazioni_storiche q WHERE q.persona_id=i.persona_id AND q.statuto_accettato AND q.informativa_ricevuta AND q.verifica_documentale) THEN b:=array_append(b,'privacy'); END IF;
 -- La segreteria verifica gli ulteriori requisiti specifici della didattica, inclusa l'equipollenza.
 IF NOT coalesce(v.requisiti_specifici_verificati,false) OR v.verificata_il<r.verificata_il THEN b:=array_append(b,'requisiti_specifici'); END IF;
 IF i.stato='in_attesa' AND i.riserva_abilitata_il IS NULL AND oggi>=inizio AND (NOT coalesce(d.ingresso_tardivo,false) OR d.approvata_il<r.verificata_il OR NOT EXISTS(
  SELECT 1 FROM public.collegamenti_persone cp WHERE cp.utente_id=d.approvata_da AND cp.persona_id=e.direttore_id AND cp.relazione='titolare'
 )) THEN b:=array_append(b,'ingresso_tardivo'); END IF;
 IF p_finale AND (NOT coalesce(d.esito_finale,false) OR d.approvata_il<r.verificata_il OR NOT EXISTS(
  SELECT 1 FROM public.collegamenti_persone cp WHERE cp.utente_id=d.approvata_da AND cp.persona_id=e.direttore_id AND cp.relazione='titolare'
 )) THEN b:=array_append(b,'verifica_finale'); END IF;
 RETURN b;
END;
$fn$;
REVOKE ALL ON FUNCTION sesto_riserva_privata.blocchi_contesto_ux(public.iscrizioni_corsi,date,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION sesto_riserva_privata.blocchi(p_id uuid,p_data date DEFAULT NULL,p_finale boolean DEFAULT false) RETURNS text[]
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE i public.iscrizioni_corsi%ROWTYPE;
BEGIN
 SELECT * INTO i FROM public.iscrizioni_corsi WHERE id=p_id;
 IF NOT FOUND THEN RETURN ARRAY['dati_non_verificabili']; END IF;
 RETURN sesto_riserva_privata.blocchi_contesto_ux(i,p_data,p_finale);
END;
$fn$;
REVOKE ALL ON FUNCTION sesto_riserva_privata.blocchi(uuid,date,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.anteprima_requisiti_corso_ux(p_edizione uuid,p_persona uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE i public.iscrizioni_corsi%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.account_corrente_abilitato(),false) OR NOT coalesce(public.owns_person(p_persona),false) THEN
  RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.edizioni_corsi e WHERE e.id=p_edizione AND e.stato IN ('programmato','attivo')) OR EXISTS(SELECT 1 FROM public.iscrizioni_corsi x WHERE x.edizione_id=p_edizione AND x.persona_id=p_persona) THEN RETURN NULL; END IF;
 i.edizione_id:=p_edizione;i.persona_id:=p_persona;i.stato:='in_attesa';
 RETURN jsonb_build_object('blocchi',to_jsonb(sesto_riserva_privata.blocchi_contesto_ux(i,NULL,false)));
END;
$fn$;
REVOKE ALL ON FUNCTION public.anteprima_requisiti_corso_ux(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.anteprima_requisiti_corso_ux(uuid,uuid) TO authenticated;
COMMIT;
