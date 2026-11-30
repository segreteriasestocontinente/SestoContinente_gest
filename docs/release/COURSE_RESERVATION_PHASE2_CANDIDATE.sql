-- Fase 2 CANDIDATA: non rilasciabile senza fase 1, collaudo SQL integrato e regole verificate.
-- Nessuna configurazione normativa implicita, nessuna retrodatazione o cancellazione.
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE public.iscrizioni_corsi IN ACCESS EXCLUSIVE MODE;
DO $preflight$
BEGIN
 IF to_regprocedure('public.proteggi_iscrizione_riserva()') IS NULL OR NOT EXISTS(
  SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='iscrizioni_corsi' AND column_name='riserva_autorizzata_il'
 ) THEN RAISE EXCEPTION 'Applicare prima la candidata riserva fase 1 in laboratorio'; END IF;
END;
$preflight$;
CREATE SCHEMA sesto_riserva_privata;
REVOKE ALL ON SCHEMA sesto_riserva_privata FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.iscrizioni_corsi ADD COLUMN riserva_abilitata_il timestamptz;
ALTER TABLE public.iscrizioni_corsi ADD COLUMN modalita_ordinaria_verificata boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.iscrizioni_corsi.modalita_ordinaria_verificata IS 'Conferma ordinaria atomica con il medesimo motore di idoneità della riserva; nessuna modifica alle iscrizioni storiche.';
CREATE INDEX iscrizioni_riserva_pendenti ON public.iscrizioni_corsi(persona_id,id) WHERE stato='in_attesa' AND riserva_autorizzata_il IS NOT NULL AND riserva_abilitata_il IS NULL;
-- Regole esplicite per edizione; nessuna età minima/equipollenza precompilata.
CREATE TABLE public.regole_riserva_corso (
 edizione_id uuid PRIMARY KEY REFERENCES public.edizioni_corsi(id),
 ente_id uuid NOT NULL REFERENCES public.enti_tesseramento_p321(id),
 eta_minima smallint NOT NULL CHECK(eta_minima BETWEEN 0 AND 100),
 certificato_richiesto boolean NOT NULL,
 brevetti_ammessi text[] NOT NULL,
 fonte text NOT NULL CHECK(length(btrim(fonte)) BETWEEN 1 AND 500),
 verificata_il timestamptz NOT NULL DEFAULT clock_timestamp(),
 verificata_da uuid NOT NULL
);
CREATE TABLE public.verifiche_riserva_corso (
 iscrizione_id uuid PRIMARY KEY REFERENCES public.iscrizioni_corsi(id),
 tutore_verificato boolean NOT NULL DEFAULT false,
 requisiti_specifici_verificati boolean NOT NULL DEFAULT false,
 verificata_il timestamptz NOT NULL DEFAULT clock_timestamp(),
 verificata_da uuid NOT NULL
);
CREATE TABLE public.approvazioni_didattiche_riserva (
 iscrizione_id uuid PRIMARY KEY REFERENCES public.iscrizioni_corsi(id),
 ingresso_tardivo boolean NOT NULL DEFAULT false,
 esito_finale boolean NOT NULL DEFAULT false,
 approvata_il timestamptz NOT NULL DEFAULT clock_timestamp(),
 approvata_da uuid NOT NULL
);
ALTER TABLE public.regole_riserva_corso ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verifiche_riserva_corso ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approvazioni_didattiche_riserva ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.regole_riserva_corso, public.verifiche_riserva_corso, public.approvazioni_didattiche_riserva FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.regole_riserva_corso, public.verifiche_riserva_corso, public.approvazioni_didattiche_riserva TO authenticated;
CREATE POLICY regole_riserva_read ON public.regole_riserva_corso FOR SELECT TO authenticated USING(public.account_corrente_abilitato() AND public.is_staff());
CREATE POLICY regole_riserva_insert ON public.regole_riserva_corso FOR INSERT TO authenticated WITH CHECK(public.account_corrente_abilitato() AND public.is_admin());
CREATE POLICY regole_riserva_update ON public.regole_riserva_corso FOR UPDATE TO authenticated USING(public.account_corrente_abilitato() AND public.is_admin()) WITH CHECK(public.account_corrente_abilitato() AND public.is_admin());
CREATE POLICY verifiche_riserva_read ON public.verifiche_riserva_corso FOR SELECT TO authenticated USING(public.account_corrente_abilitato() AND public.is_staff());
CREATE POLICY verifiche_riserva_insert ON public.verifiche_riserva_corso FOR INSERT TO authenticated WITH CHECK(public.account_corrente_abilitato() AND public.is_staff());
CREATE POLICY verifiche_riserva_update ON public.verifiche_riserva_corso FOR UPDATE TO authenticated USING(public.account_corrente_abilitato() AND public.is_staff()) WITH CHECK(public.account_corrente_abilitato() AND public.is_staff());
CREATE FUNCTION sesto_riserva_privata.responsabile(p_iscrizione uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
 SELECT auth.uid() IS NOT NULL AND public.account_corrente_abilitato() AND EXISTS(
  SELECT 1 FROM public.iscrizioni_corsi i JOIN public.edizioni_corsi e ON e.id=i.edizione_id
   JOIN public.assegnazioni_istruttori a ON a.edizione_id=e.id AND a.persona_id=e.direttore_id AND a.ruolo='responsabile'
   JOIN public.collegamenti_persone c ON c.persona_id=a.persona_id AND c.relazione='titolare'
   JOIN public.ruoli_utente r ON r.utente_id=c.utente_id AND r.ruolo='istruttore'
  WHERE i.id=p_iscrizione AND c.utente_id=auth.uid()
 );
$fn$;
REVOKE ALL ON FUNCTION sesto_riserva_privata.responsabile(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA sesto_riserva_privata TO authenticated;
GRANT EXECUTE ON FUNCTION sesto_riserva_privata.responsabile(uuid) TO authenticated;
CREATE POLICY approvazioni_riserva_read ON public.approvazioni_didattiche_riserva FOR SELECT TO authenticated USING(public.account_corrente_abilitato() AND (public.is_staff() OR sesto_riserva_privata.responsabile(iscrizione_id)));
CREATE POLICY approvazioni_riserva_insert ON public.approvazioni_didattiche_riserva FOR INSERT TO authenticated WITH CHECK(sesto_riserva_privata.responsabile(iscrizione_id));
CREATE POLICY approvazioni_riserva_update ON public.approvazioni_didattiche_riserva FOR UPDATE TO authenticated USING(sesto_riserva_privata.responsabile(iscrizione_id)) WITH CHECK(sesto_riserva_privata.responsabile(iscrizione_id));
-- Le tre registrazioni non si possono riassegnare o retrodatare. Il revisore è registrato dal DB.
CREATE FUNCTION sesto_riserva_privata.timbra_verifica() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.account_corrente_abilitato(),false) THEN RAISE EXCEPTION 'Verifica non autorizzata' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_NAME='regole_riserva_corso' THEN
  IF NOT coalesce(public.is_admin(),false) THEN RAISE EXCEPTION 'Configurazione riservata all’amministratore' USING ERRCODE='42501'; END IF;
  IF TG_OP='UPDATE' AND NEW.edizione_id<>OLD.edizione_id THEN RAISE EXCEPTION 'Edizione immutabile' USING ERRCODE='P3853'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.edizioni_corsi e JOIN public.corsi c ON c.id=e.corso_id JOIN public.enti_tesseramento_p321 t ON t.id=NEW.ente_id
   WHERE e.id=NEW.edizione_id AND e.stato IN ('programmato','attivo') AND t.attivo
   AND (c.tipo NOT IN ('ARA','APNEA') OR lower(btrim(t.nome)) IN ('fipsas','federazione italiana pesca sportiva e attività subacquee'))) THEN
   RAISE EXCEPTION 'Verificare ente federale ed edizione' USING ERRCODE='P3853';
  END IF;
  NEW.verificata_il:=clock_timestamp();NEW.verificata_da:=auth.uid();
 ELSIF TG_TABLE_NAME='verifiche_riserva_corso' THEN
  IF NOT coalesce(public.is_staff(),false) THEN RAISE EXCEPTION 'Verifica riservata alla segreteria' USING ERRCODE='42501'; END IF;
  IF TG_OP='UPDATE' AND NEW.iscrizione_id<>OLD.iscrizione_id THEN RAISE EXCEPTION 'Iscrizione immutabile' USING ERRCODE='P3853'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.iscrizioni_corsi i WHERE i.id=NEW.iscrizione_id AND (i.riserva_autorizzata_il IS NOT NULL AND i.stato='in_attesa' OR i.stato='iscritto')) THEN RAISE EXCEPTION 'Riserva non operativa' USING ERRCODE='P3853'; END IF;
  NEW.verificata_il:=clock_timestamp();NEW.verificata_da:=auth.uid();
 ELSE
  IF NOT sesto_riserva_privata.responsabile(NEW.iscrizione_id) THEN RAISE EXCEPTION 'Verifica riservata al responsabile' USING ERRCODE='42501'; END IF;
  IF TG_OP='UPDATE' AND NEW.iscrizione_id<>OLD.iscrizione_id THEN RAISE EXCEPTION 'Iscrizione immutabile' USING ERRCODE='P3853'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.iscrizioni_corsi i WHERE i.id=NEW.iscrizione_id AND (i.riserva_autorizzata_il IS NOT NULL AND i.stato='in_attesa' OR i.stato='iscritto')) THEN RAISE EXCEPTION 'Riserva non disponibile' USING ERRCODE='P3853'; END IF;
  IF NEW.esito_finale AND NOT EXISTS(SELECT 1 FROM public.iscrizioni_corsi i JOIN public.edizioni_corsi e ON e.id=i.edizione_id WHERE i.id=NEW.iscrizione_id AND i.stato='iscritto' AND e.fine<=(now() AT TIME ZONE 'Europe/Rome')::date AND NOT EXISTS(SELECT 1 FROM public.lezioni l WHERE l.edizione_id=e.id AND l.annullata_il IS NULL AND l.fine>now())) THEN RAISE EXCEPTION 'Verifica finale anticipata rispetto al termine delle attività' USING ERRCODE='P3853'; END IF;
  NEW.approvata_il:=clock_timestamp();NEW.approvata_da:=auth.uid();
 END IF;
 RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION sesto_riserva_privata.timbra_verifica() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER timbra_regole_riserva BEFORE INSERT OR UPDATE ON public.regole_riserva_corso FOR EACH ROW EXECUTE FUNCTION sesto_riserva_privata.timbra_verifica();
CREATE TRIGGER timbra_verifiche_riserva BEFORE INSERT OR UPDATE ON public.verifiche_riserva_corso FOR EACH ROW EXECUTE FUNCTION sesto_riserva_privata.timbra_verifica();
CREATE TRIGGER timbra_approvazioni_riserva BEFORE INSERT OR UPDATE ON public.approvazioni_didattiche_riserva FOR EACH ROW EXECUTE FUNCTION sesto_riserva_privata.timbra_verifica();
-- Lettura interna: esporre solo esiti minimi, mai documenti o diagnosi agli istruttori.
CREATE FUNCTION sesto_riserva_privata.blocchi(p_id uuid,p_data date DEFAULT NULL,p_finale boolean DEFAULT false) RETURNS text[]
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE i public.iscrizioni_corsi%ROWTYPE; e public.edizioni_corsi%ROWTYPE; r public.regole_riserva_corso%ROWTYPE; v public.verifiche_riserva_corso%ROWTYPE;
 d public.approvazioni_didattiche_riserva%ROWTYPE; b text[]:='{}'; oggi date:=(now() AT TIME ZONE 'Europe/Rome')::date;
 inizio date; riferimento date; nascita date; anni integer; valido boolean;
BEGIN
 SELECT * INTO i FROM public.iscrizioni_corsi WHERE id=p_id;
 IF NOT FOUND THEN RETURN ARRAY['dati_non_verificabili']; END IF;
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
REVOKE ALL ON FUNCTION sesto_riserva_privata.blocchi(uuid,date,boolean) FROM PUBLIC,anon,authenticated,service_role;
-- Guardia sulle transizioni: anche API dirette e modulo avanzato devono rispettarla.
CREATE OR REPLACE FUNCTION public.proteggi_iscrizione_riserva() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE staff boolean:=auth.uid() IS NOT NULL AND coalesce(public.is_staff(),false) AND coalesce(public.account_corrente_abilitato(),false);
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.riserva_abilitata_il IS NOT NULL OR NEW.modalita_ordinaria_verificata THEN RAISE EXCEPTION 'Attivazione non impostabile' USING ERRCODE='P3851'; END IF;
  IF NEW.riserva_autorizzata_il IS NULL THEN
   IF NEW.stato='iscritto' THEN RAISE EXCEPTION 'Confermare mediante il percorso di idoneità verificata' USING ERRCODE='P3852'; END IF;
   RETURN NEW;
  END IF;
  IF NOT staff THEN RAISE EXCEPTION 'Riserva non autorizzata' USING ERRCODE='42501'; END IF;
  IF NEW.stato<>'in_attesa' THEN RAISE EXCEPTION 'Riserva non operativa' USING ERRCODE='P3852'; END IF;
  NEW.riserva_autorizzata_il:=clock_timestamp();NEW.iscritta_il:=NEW.riserva_autorizzata_il;
  RETURN NEW;
 END IF;
 IF NEW.riserva_abilitata_il IS DISTINCT FROM OLD.riserva_abilitata_il THEN RAISE EXCEPTION 'Attivazione non modificabile' USING ERRCODE='P3851'; END IF;
 IF NEW.modalita_ordinaria_verificata IS DISTINCT FROM OLD.modalita_ordinaria_verificata THEN
  IF NOT staff OR OLD.modalita_ordinaria_verificata OR NOT NEW.modalita_ordinaria_verificata
  OR OLD.stato<>'iscritto' OR NEW.stato<>'iscritto' OR OLD.riserva_autorizzata_il IS NULL OR OLD.riserva_abilitata_il IS NULL
  OR OLD.riserva_autorizzata_il<transaction_timestamp() OR OLD.riserva_abilitata_il<transaction_timestamp()
  THEN RAISE EXCEPTION 'Modalità di conferma non modificabile' USING ERRCODE='P3851'; END IF;
 END IF;
 IF NEW.riserva_autorizzata_il IS DISTINCT FROM OLD.riserva_autorizzata_il THEN
  IF NOT staff OR OLD.riserva_autorizzata_il IS NOT NULL OR NEW.riserva_autorizzata_il IS NULL OR OLD.stato<>'in_attesa' OR NEW.stato<>'in_attesa' THEN RAISE EXCEPTION 'Autorizzazione immutabile' USING ERRCODE='P3851'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.edizioni_corsi e
   WHERE e.id=OLD.edizione_id AND e.stato IN ('programmato','attivo')
   AND e.direttore_id IS DISTINCT FROM OLD.persona_id
   AND NOT EXISTS(SELECT 1 FROM public.adesioni a WHERE a.stagione_id=e.stagione_id AND a.persona_id=OLD.persona_id AND a.stato NOT IN ('attiva','da_perfezionare')))
   OR EXISTS(SELECT 1 FROM public.assegnazioni_istruttori a WHERE a.edizione_id=OLD.edizione_id AND a.persona_id=OLD.persona_id)
   OR (EXISTS(SELECT 1 FROM public.qualifiche_istruttori q WHERE q.persona_id=OLD.persona_id) AND NOT EXISTS(SELECT 1 FROM public.deroghe_iscrizioni_corsi d WHERE d.iscrizione_id=OLD.id))
  THEN RAISE EXCEPTION 'Richiesta non autorizzabile' USING ERRCODE='P3852'; END IF;
  NEW.riserva_autorizzata_il:=clock_timestamp(); -- conserva la data della richiesta originaria
 END IF;
 IF NEW.riserva_autorizzata_il IS NULL THEN
  IF NEW.stato='iscritto' AND OLD.stato IS DISTINCT FROM NEW.stato THEN RAISE EXCEPTION 'Confermare mediante il percorso di idoneità verificata' USING ERRCODE='P3852'; END IF;
  -- Iscrizione ordinaria preesistente: non alterare lo storico, ma la nuova conclusione richiede idoneità.
  IF OLD.stato='iscritto' AND NEW.stato='concluso' AND (NOT staff OR cardinality(sesto_riserva_privata.blocchi(OLD.id,NULL,true))<>0) THEN
   RAISE EXCEPTION 'Requisiti e verifica didattica finale mancanti' USING ERRCODE='P3852';
  END IF;
  RETURN NEW;
 END IF;
 IF NEW.iscritta_il IS DISTINCT FROM OLD.iscritta_il OR (NEW.persona_id,NEW.edizione_id) IS DISTINCT FROM (OLD.persona_id,OLD.edizione_id) THEN RAISE EXCEPTION 'Identità e data immutabili' USING ERRCODE='P3851'; END IF;
 IF NEW.stato=OLD.stato THEN RETURN NEW; END IF;
 IF NEW.stato IN ('ritirato','respinto') THEN RETURN NEW; END IF;
 IF OLD.stato='in_attesa' AND NEW.stato='iscritto' AND OLD.riserva_abilitata_il IS NULL
 THEN -- La scrittura resta soggetta alla RLS; la promozione interna richiede tutti i requisiti.
  PERFORM public.blocco_tess_p321();
  IF cardinality(sesto_riserva_privata.blocchi(OLD.id,NULL,false))<>0 THEN RAISE EXCEPTION 'Requisiti da perfezionare' USING ERRCODE='P3852'; END IF;
  NEW.riserva_abilitata_il:=clock_timestamp(); RETURN NEW;
 END IF;
 IF OLD.stato='iscritto' AND NEW.stato='concluso' AND OLD.riserva_abilitata_il IS NOT NULL AND staff
 AND cardinality(sesto_riserva_privata.blocchi(OLD.id,NULL,true))=0 THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Transizione della riserva non consentita' USING ERRCODE='P3852';
END;
$fn$;
REVOKE ALL ON FUNCTION public.proteggi_iscrizione_riserva() FROM PUBLIC,anon,authenticated,service_role;
-- Serializzare le scritture che possono modificare i requisiti rispetto alla loro verifica.
-- Il lock esistente tutela già adesioni, tessere e iscrizioni. Le nuove tabelle e i flussi
-- coinvolti devono acquisirlo a livello statement, prima dei lock sulle singole righe.
DO $locks$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['regole_riserva_corso','verifiche_riserva_corso','approvazioni_didattiche_riserva','certificati_medici','brevetti_allievi','persone','relazioni_tutori','edizioni_corsi','lezioni','richieste','provenienza_accettazioni_storiche','presenze','enti_tesseramento_p321','assegnazioni_istruttori','collegamenti_persone','qualifiche_istruttori','deroghe_iscrizioni_corsi','addebiti_corsi'] LOOP
  EXECUTE format('CREATE TRIGGER aaa_riserva_statement_lock BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.serializza_scrittura_tess_p321()',t);
 END LOOP;
END;
$locks$;
-- Incasso anticipato: ammissibile nella stagione attiva su riserva autorizzata,
-- non su una richiesta semplice. Una quota esistente rimane legata alla stessa iscrizione.
CREATE OR REPLACE FUNCTION public.verifica_iscrizione_quota_attiva() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.iscrizione_id IS DISTINCT FROM OLD.iscrizione_id THEN RAISE EXCEPTION 'Impossibile riassegnare una quota esistente' USING ERRCODE='P3412'; END IF;
  RETURN NEW;
 END IF;
 IF NOT EXISTS(
  SELECT 1 FROM public.iscrizioni_corsi i JOIN public.edizioni_corsi e ON e.id=i.edizione_id JOIN public.stagioni s ON s.id=e.stagione_id
  WHERE i.id=NEW.iscrizione_id AND s.attiva IS TRUE AND
  ((i.stato='iscritto' AND e.stato='attivo') OR (i.stato='in_attesa' AND i.riserva_autorizzata_il IS NOT NULL AND e.stato IN ('programmato','attivo')))
 ) THEN RAISE EXCEPTION 'Iscrizione o riserva non addebitabile nella stagione attiva' USING ERRCODE='P3412'; END IF;
 RETURN NEW;
END;
$fn$;
-- Le presenze già registrate non vengono riscritte; un nuovo presente non può precedere l'attivazione.
CREATE FUNCTION sesto_riserva_privata.verifica_presenza_riserva() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE i public.iscrizioni_corsi%ROWTYPE; l public.lezioni%ROWTYPE; verifica timestamptz;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.persona_id,NEW.lezione_id)=(OLD.persona_id,OLD.lezione_id) AND NEW.presente IS NOT DISTINCT FROM OLD.presente THEN RETURN NEW; END IF;
 IF NOT NEW.presente THEN RETURN NEW; END IF;
 SELECT * INTO l FROM public.lezioni WHERE id=NEW.lezione_id;
 SELECT * INTO i FROM public.iscrizioni_corsi WHERE edizione_id=l.edizione_id AND persona_id=NEW.persona_id;
 IF i.riserva_autorizzata_il IS NULL THEN
  -- Una presenza storica già registrata rimane consultabile; non attribuire frequenza nuova prima della verifica.
  IF i.stato IS DISTINCT FROM 'iscritto' THEN RETURN NEW; END IF;
  SELECT verificata_il INTO verifica FROM public.verifiche_riserva_corso WHERE iscrizione_id=i.id;
  IF verifica IS NULL OR l.inizio<verifica OR l.inizio>now() OR cardinality(sesto_riserva_privata.blocchi(i.id,(l.inizio AT TIME ZONE 'Europe/Rome')::date,false))<>0 THEN
   RAISE EXCEPTION 'Idoneità dell’iscrizione preesistente non verificata alla data della lezione' USING ERRCODE='P3852';
  END IF;
  RETURN NEW;
 END IF;
 IF i.riserva_abilitata_il IS NULL OR l.inizio<i.riserva_abilitata_il OR l.inizio>now() OR
 cardinality(sesto_riserva_privata.blocchi(i.id,(l.inizio AT TIME ZONE 'Europe/Rome')::date,false))<>0 THEN
  RAISE EXCEPTION 'Allievo non abilitato alla frequenza' USING ERRCODE='P3852';
 END IF;
 RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION sesto_riserva_privata.verifica_presenza_riserva() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_verifica_presenza_riserva BEFORE INSERT OR UPDATE ON public.presenze FOR EACH ROW EXECUTE FUNCTION sesto_riserva_privata.verifica_presenza_riserva();
CREATE FUNCTION sesto_riserva_privata.verifica_brevetto_riserva() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE i public.iscrizioni_corsi%ROWTYPE; verifica timestamptz;
BEGIN
 IF NEW.origine='esterno' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.ottenuto_il IS NOT DISTINCT FROM OLD.ottenuto_il THEN RETURN NEW; END IF;
 SELECT * INTO i FROM public.iscrizioni_corsi WHERE edizione_id=NEW.edizione_id AND persona_id=NEW.persona_id;
 IF i.riserva_autorizzata_il IS NULL THEN
  IF i.stato IS DISTINCT FROM 'iscritto' THEN RETURN NEW; END IF;
  SELECT verificata_il INTO verifica FROM public.verifiche_riserva_corso WHERE iscrizione_id=i.id;
  IF verifica IS NULL OR NEW.ottenuto_il IS NULL OR NEW.ottenuto_il<(verifica AT TIME ZONE 'Europe/Rome')::date OR NEW.ottenuto_il>(now() AT TIME ZONE 'Europe/Rome')::date OR cardinality(sesto_riserva_privata.blocchi(i.id,NEW.ottenuto_il,true))<>0 THEN
   RAISE EXCEPTION 'Brevetto non autorizzato: requisiti da verificare' USING ERRCODE='P3852';
  END IF;
  RETURN NEW;
 END IF;
 IF i.riserva_abilitata_il IS NULL OR NEW.ottenuto_il IS NULL OR NEW.ottenuto_il<(i.riserva_abilitata_il AT TIME ZONE 'Europe/Rome')::date OR NEW.ottenuto_il>(now() AT TIME ZONE 'Europe/Rome')::date OR
 cardinality(sesto_riserva_privata.blocchi(i.id,NEW.ottenuto_il,true))<>0 THEN RAISE EXCEPTION 'Brevetto non autorizzato: requisiti da verificare' USING ERRCODE='P3852'; END IF;
 RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION sesto_riserva_privata.verifica_brevetto_riserva() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_verifica_brevetto_riserva BEFORE INSERT OR UPDATE ON public.brevetti_allievi FOR EACH ROW EXECUTE FUNCTION sesto_riserva_privata.verifica_brevetto_riserva();
-- Esito dinamico, senza divulgare il contenuto sanitario. Nessun aggiornamento dello storico.
CREATE FUNCTION sesto_riserva_privata.esito(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE i public.iscrizioni_corsi%ROWTYPE; b text[]; stato text; dettagli boolean; nome text; cognome text;
BEGIN
 SELECT * INTO i FROM public.iscrizioni_corsi WHERE id=p_id;
 IF NOT FOUND OR (i.riserva_autorizzata_il IS NULL AND i.stato<>'iscritto') THEN RETURN NULL; END IF;
 IF coalesce(auth.role(),'')<>'service_role' AND (auth.uid() IS NULL OR NOT coalesce(public.account_corrente_abilitato(),false) OR
 NOT (coalesce(public.is_staff(),false) OR coalesce(public.owns_person(i.persona_id),false) OR coalesce(public.insegna_edizione(i.edizione_id),false))) THEN RETURN NULL; END IF;
 dettagli:=coalesce(auth.role(),'')='service_role' OR coalesce(public.is_staff(),false) OR coalesce(public.owns_person(i.persona_id),false);
 SELECT p.nome,p.cognome INTO nome,cognome FROM public.persone p WHERE p.id=i.persona_id;
 IF i.stato IN ('ritirato','respinto','concluso') THEN RETURN jsonb_build_object('stato','storica','nome',nome,'cognome',cognome); END IF;
 b:=sesto_riserva_privata.blocchi(i.id,NULL,false);
 stato:=CASE WHEN i.stato='iscritto' AND (i.riserva_abilitata_il IS NOT NULL OR i.riserva_autorizzata_il IS NULL) THEN CASE WHEN cardinality(b)=0 THEN 'idonea' WHEN i.riserva_autorizzata_il IS NULL AND NOT EXISTS(SELECT 1 FROM public.verifiche_riserva_corso v WHERE v.iscrizione_id=i.id) THEN 'da_verificare' ELSE 'sospesa' END WHEN cardinality(b)=0 THEN 'pronta' ELSE 'con_riserva' END;
 RETURN jsonb_build_object('stato',stato,'modalita',CASE WHEN i.modalita_ordinaria_verificata OR i.riserva_autorizzata_il IS NULL THEN 'ordinaria' ELSE 'riserva' END,'nome',nome,'cognome',cognome,'blocchi',CASE WHEN dettagli THEN to_jsonb(b) ELSE '[]'::jsonb END);
END;
$fn$;
REVOKE ALL ON FUNCTION sesto_riserva_privata.esito(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA sesto_riserva_privata TO service_role;
GRANT EXECUTE ON FUNCTION sesto_riserva_privata.esito(uuid) TO authenticated,service_role;
CREATE VIEW public.gest_idoneita_riserva WITH(security_invoker=true) AS
 SELECT i.id,i.edizione_id,i.persona_id,i.stato,i.riserva_abilitata_il,sesto_riserva_privata.esito(i.id) AS esito
 FROM public.iscrizioni_corsi i WHERE i.riserva_autorizzata_il IS NOT NULL OR i.stato='iscritto';
REVOKE ALL ON public.gest_idoneita_riserva FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.gest_idoneita_riserva TO authenticated,service_role;
-- Deroga istruttori e riserva sono due autorizzazioni distinte ma atomiche.
CREATE FUNCTION public.iscrivi_con_riserva_istruttore(p_edizione uuid,p_persona uuid,p_motivo text) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE v_id uuid:=gen_random_uuid();
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) OR NOT coalesce(public.account_corrente_abilitato(),false) THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 IF p_motivo IS NULL OR length(btrim(p_motivo)) NOT BETWEEN 5 AND 500 OR NOT EXISTS(SELECT 1 FROM public.qualifiche_istruttori WHERE persona_id=p_persona) THEN RAISE EXCEPTION 'Deroga istruttore non valida' USING ERRCODE='P3521'; END IF;
 -- Stesso lock transazionale del registro P321, senza concedere EXECUTE al suo helper privato.
 PERFORM pg_catalog.pg_advisory_xact_lock(321,3701);
 INSERT INTO public.deroghe_iscrizioni_corsi(iscrizione_id,motivo) VALUES(v_id,btrim(p_motivo));
 INSERT INTO public.iscrizioni_corsi(id,edizione_id,persona_id,stato,riserva_autorizzata_il)
 VALUES(v_id,p_edizione,p_persona,'in_attesa',clock_timestamp());
 RETURN v_id;
END;
$fn$;
REVOKE ALL ON FUNCTION public.iscrivi_con_riserva_istruttore(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.iscrivi_con_riserva_istruttore(uuid,uuid,text) TO authenticated;
-- Regolarizzazione automatica mirata, all'interno della stessa transazione che perfeziona la prova.
-- La scansione globale è riservata al cron; i trigger aggiornano solo le iscrizioni della persona interessata.
CREATE FUNCTION sesto_riserva_privata.promuovi(p_persona uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v record; n integer:=0;
BEGIN
 PERFORM public.blocco_tess_p321();
 FOR v IN SELECT id FROM public.iscrizioni_corsi WHERE stato='in_attesa' AND riserva_autorizzata_il IS NOT NULL AND riserva_abilitata_il IS NULL
 AND (p_persona IS NULL OR persona_id=p_persona) ORDER BY id LOOP
  IF cardinality(sesto_riserva_privata.blocchi(v.id,NULL,false))=0 THEN
   BEGIN
    UPDATE public.iscrizioni_corsi SET stato='iscritto' WHERE id=v.id AND stato='in_attesa' AND riserva_abilitata_il IS NULL;
    IF FOUND THEN n:=n+1; END IF;
   EXCEPTION WHEN SQLSTATE 'P3413' OR SQLSTATE 'P3421' OR SQLSTATE 'P3520' OR SQLSTATE 'P3521' OR SQLSTATE 'P3852' THEN
    -- Il vincolo preesistente prevale; la riserva resta in attesa, non si annulla il perfezionamento.
    CONTINUE;
   END;
  END IF;
 END LOOP;
 RETURN n;
END;
$fn$;
REVOKE ALL ON FUNCTION sesto_riserva_privata.promuovi(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION sesto_riserva_privata.rivaluta_prova() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE p uuid;
BEGIN
 IF TG_TABLE_NAME='tesseramenti' THEN SELECT persona_id INTO p FROM public.adesioni WHERE id=NEW.adesione_id;
 ELSIF TG_TABLE_NAME IN ('verifiche_riserva_corso','approvazioni_didattiche_riserva') THEN SELECT persona_id INTO p FROM public.iscrizioni_corsi WHERE id=NEW.iscrizione_id;
 ELSE p:=NEW.persona_id; END IF;
 IF p IS NOT NULL THEN PERFORM sesto_riserva_privata.promuovi(p); END IF;
 RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION sesto_riserva_privata.rivaluta_prova() FROM PUBLIC,anon,authenticated,service_role;
DO $promozioni$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['tesseramenti','adesioni','certificati_medici','brevetti_allievi','richieste','provenienza_accettazioni_storiche','verifiche_riserva_corso','approvazioni_didattiche_riserva'] LOOP
  EXECUTE format('CREATE TRIGGER zz_rivaluta_riserva AFTER INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION sesto_riserva_privata.rivaluta_prova()',t);
 END LOOP;
END;
$promozioni$;
-- Conferma ordinaria: stesso motore, ma tutto nella medesima transazione.
-- Se anche un solo requisito manca, l'inserimento ordinario viene annullato; la
-- segreteria può scegliere esplicitamente la riserva. La richiesta già esistente resta intatta.
CREATE FUNCTION public.iscrivi_ordinaria_verificata(
 p_edizione uuid,p_persona uuid,p_iscrizione uuid DEFAULT NULL,p_motivo text DEFAULT NULL,
 p_requisiti_specifici boolean DEFAULT false,p_tutore boolean DEFAULT false,p_note text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE v_id uuid:=coalesce(p_iscrizione,gen_random_uuid()); v_state text; v_istruttore boolean;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) OR NOT coalesce(public.account_corrente_abilitato(),false) THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 IF p_requisiti_specifici IS DISTINCT FROM true OR p_tutore IS NULL THEN RAISE EXCEPTION 'Verificare espressamente i requisiti specifici' USING ERRCODE='P3852'; END IF;
 -- Stesso lock transazionale del registro P321, senza concedere EXECUTE al suo helper privato.
 PERFORM pg_catalog.pg_advisory_xact_lock(321,3701);
 SELECT EXISTS(SELECT 1 FROM public.qualifiche_istruttori WHERE persona_id=p_persona) INTO v_istruttore;
 IF p_iscrizione IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM public.iscrizioni_corsi WHERE id=v_id AND edizione_id=p_edizione AND persona_id=p_persona AND stato='in_attesa' AND riserva_autorizzata_il IS NULL FOR UPDATE) THEN RAISE EXCEPTION 'Richiesta non più disponibile' USING ERRCODE='P3852'; END IF;
 END IF;
 IF v_istruttore AND NOT EXISTS(SELECT 1 FROM public.deroghe_iscrizioni_corsi WHERE iscrizione_id=v_id) THEN
  IF p_motivo IS NULL OR length(btrim(p_motivo)) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'Serve la deroga istruttore' USING ERRCODE='P3521'; END IF;
  INSERT INTO public.deroghe_iscrizioni_corsi(iscrizione_id,motivo) VALUES(v_id,btrim(p_motivo));
 END IF;
 IF p_iscrizione IS NULL THEN
  INSERT INTO public.iscrizioni_corsi(id,edizione_id,persona_id,stato,riserva_autorizzata_il,note)
  VALUES(v_id,p_edizione,p_persona,'in_attesa',clock_timestamp(),p_note);
 ELSE
  UPDATE public.iscrizioni_corsi SET riserva_autorizzata_il=clock_timestamp(),note=coalesce(p_note,note) WHERE id=v_id;
 END IF;
 INSERT INTO public.verifiche_riserva_corso(iscrizione_id,tutore_verificato,requisiti_specifici_verificati)
 VALUES(v_id,p_tutore,true);
 SELECT stato::text INTO v_state FROM public.iscrizioni_corsi WHERE id=v_id;
 IF v_state IS DISTINCT FROM 'iscritto' THEN RAISE EXCEPTION 'Requisiti mancanti: scegli una riserva o regolarizza prima della conferma' USING ERRCODE='P3852'; END IF;
 UPDATE public.iscrizioni_corsi SET modalita_ordinaria_verificata=true WHERE id=v_id;
 RETURN v_id;
END;
$fn$;
REVOKE ALL ON FUNCTION public.iscrivi_ordinaria_verificata(uuid,uuid,uuid,text,boolean,boolean,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.iscrivi_ordinaria_verificata(uuid,uuid,uuid,text,boolean,boolean,text) TO authenticated;
-- Rinnovi con decorrenza futura: una sola programmazione aperta per tessera, senza duplicare il registro.
CREATE TABLE public.rinnovi_tessere_programmati (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tessera_id uuid NOT NULL REFERENCES public.tesseramenti(id) ON DELETE CASCADE,
 revisione_attesa bigint NOT NULL CHECK(revisione_attesa>0),
 numero_tessera text CHECK(char_length(numero_tessera)<=200),
 emessa_il date NOT NULL,
 decorrenza_il date NOT NULL,
 scade_il date NOT NULL,
 fonte text NOT NULL CHECK(length(btrim(fonte)) BETWEEN 1 AND 500),
 stato text NOT NULL DEFAULT 'programmato' CHECK(stato IN ('programmato','applicato','da_verificare','annullato')),
 registrata_il timestamptz NOT NULL DEFAULT clock_timestamp(),
 registrata_da uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 elaborata_il timestamptz,
 revisione_applicata bigint,
 CHECK(emessa_il<=decorrenza_il AND decorrenza_il<=scade_il)
);
CREATE UNIQUE INDEX rinnovo_programmato_unico ON public.rinnovi_tessere_programmati(tessera_id) WHERE stato IN ('programmato','da_verificare');
ALTER TABLE public.rinnovi_tessere_programmati ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rinnovi_tessere_programmati FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.rinnovi_tessere_programmati TO authenticated;
CREATE POLICY rinnovi_read ON public.rinnovi_tessere_programmati FOR SELECT TO authenticated USING(public.account_corrente_abilitato() AND public.is_staff());
CREATE POLICY rinnovi_insert ON public.rinnovi_tessere_programmati FOR INSERT TO authenticated WITH CHECK(public.account_corrente_abilitato() AND public.is_staff());
CREATE FUNCTION sesto_riserva_privata.verifica_rinnovo_programmato() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE t public.tesseramenti%ROWTYPE; e public.enti_tesseramento_p321%ROWTYPE; oggi date:=(now() AT TIME ZONE 'Europe/Rome')::date;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) OR NOT coalesce(public.account_corrente_abilitato(),false) THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 PERFORM public.blocco_tess_p321();
 SELECT * INTO t FROM public.tesseramenti WHERE id=NEW.tessera_id FOR UPDATE;
 IF NOT FOUND OR t.revisione<>NEW.revisione_attesa THEN RAISE EXCEPTION 'Revisione non corrente' USING ERRCODE='P3701'; END IF;
 SELECT * INTO e FROM public.enti_tesseramento_p321 WHERE id=t.ente_id AND attivo;
 IF NOT FOUND OR t.stato NOT IN ('attiva','scaduta') OR NEW.emessa_il>oggi OR NEW.decorrenza_il<=oggi OR NEW.scade_il<=t.scade_il OR
 NOT EXISTS(SELECT 1 FROM public.adesioni a WHERE a.id=t.adesione_id AND a.stato IN ('attiva','da_perfezionare')) THEN
  RAISE EXCEPTION 'Rinnovo non programmabile: verificare emissione effettiva, decorrenza e adesione' USING ERRCODE='P3703';
 END IF;
 NEW.numero_tessera:=nullif(btrim(NEW.numero_tessera),'');
 IF e.numero_obbligatorio AND NEW.numero_tessera IS NULL THEN RAISE EXCEPTION 'Numero tessera obbligatorio' USING ERRCODE='P3703'; END IF;
 NEW.stato:='programmato';NEW.registrata_il:=clock_timestamp();NEW.registrata_da:=auth.uid();NEW.elaborata_il:=NULL;NEW.revisione_applicata:=NULL;
 RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION sesto_riserva_privata.verifica_rinnovo_programmato() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER verifica_rinnovo_programmato BEFORE INSERT ON public.rinnovi_tessere_programmati FOR EACH ROW EXECUTE FUNCTION sesto_riserva_privata.verifica_rinnovo_programmato();
CREATE FUNCTION public.annulla_rinnovo_programmato(p_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) OR NOT coalesce(public.account_corrente_abilitato(),false) THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 PERFORM public.blocco_tess_p321();
 UPDATE public.rinnovi_tessere_programmati SET stato='annullato',elaborata_il=clock_timestamp() WHERE id=p_id AND stato IN ('programmato','da_verificare');
 IF NOT FOUND THEN RAISE EXCEPTION 'Rinnovo non più modificabile' USING ERRCODE='P3701'; END IF;
 RETURN p_id;
END;
$fn$;
REVOKE ALL ON FUNCTION public.annulla_rinnovo_programmato(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.annulla_rinnovo_programmato(uuid) TO authenticated;
CREATE FUNCTION sesto_riserva_privata.applica_rinnovi_programmati() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE r public.rinnovi_tessere_programmati%ROWTYPE; t public.tesseramenti%ROWTYPE; n integer:=0; oggi date:=(now() AT TIME ZONE 'Europe/Rome')::date;
BEGIN
 PERFORM public.blocco_tess_p321();
 FOR r IN SELECT * FROM public.rinnovi_tessere_programmati WHERE stato='programmato' AND decorrenza_il<=oggi ORDER BY id FOR UPDATE LOOP
  SELECT * INTO t FROM public.tesseramenti WHERE id=r.tessera_id FOR UPDATE;
  IF NOT FOUND OR t.revisione<>r.revisione_attesa OR t.stato NOT IN ('attiva','scaduta') OR r.scade_il<oggi OR
   NOT EXISTS(SELECT 1 FROM public.enti_tesseramento_p321 e WHERE e.id=t.ente_id AND e.attivo) OR
   NOT EXISTS(SELECT 1 FROM public.adesioni a WHERE a.id=t.adesione_id AND a.stato IN ('attiva','da_perfezionare')) THEN
   UPDATE public.rinnovi_tessere_programmati SET stato='da_verificare',elaborata_il=clock_timestamp() WHERE id=r.id;
   CONTINUE;
  END IF;
  BEGIN
   -- Registro canonico e suoi trigger: unicità, validazione, revisione e storico restano operativi.
   UPDATE public.tesseramenti SET numero_tessera=r.numero_tessera,emessa_il=r.emessa_il,scade_il=r.scade_il,stato='attiva' WHERE id=t.id AND revisione=r.revisione_attesa;
   IF NOT FOUND THEN RAISE EXCEPTION 'Revisione non corrente' USING ERRCODE='P3701'; END IF;
   UPDATE public.tesseramenti_revisioni SET tipo='rinnovo' WHERE tessera_id=t.id AND revisione=t.revisione;
   UPDATE public.rinnovi_tessere_programmati SET stato='applicato',revisione_applicata=t.revisione+1,elaborata_il=clock_timestamp() WHERE id=r.id;
   n:=n+1;
  EXCEPTION WHEN unique_violation OR check_violation OR SQLSTATE 'P3701' OR SQLSTATE 'P3702' OR SQLSTATE 'P3703' THEN
   UPDATE public.rinnovi_tessere_programmati SET stato='da_verificare',elaborata_il=clock_timestamp() WHERE id=r.id;
  END;
 END LOOP;
 RETURN n;
END;
$fn$;
REVOKE ALL ON FUNCTION sesto_riserva_privata.applica_rinnovi_programmati() FROM PUBLIC,anon,authenticated,service_role;
-- Tesseramento esterno: attestazione separata, revisionata e riferita a una tessera canonica,
-- non una seconda tessera o una deroga federale. Registrazione esterna atomica.
CREATE TABLE public.attestazioni_tessere_esterne (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tessera_id uuid NOT NULL REFERENCES public.tesseramenti(id) ON DELETE CASCADE,
 revisione bigint NOT NULL CHECK(revisione>0),
 associazione text NOT NULL CHECK(length(btrim(associazione)) BETWEEN 1 AND 200),
 riferimento text NOT NULL CHECK(length(btrim(riferimento)) BETWEEN 1 AND 500),
 verificata_il timestamptz NOT NULL DEFAULT clock_timestamp(),
 verificata_da uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 UNIQUE(tessera_id,revisione)
);
ALTER TABLE public.attestazioni_tessere_esterne ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attestazioni_tessere_esterne FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.attestazioni_tessere_esterne TO authenticated;
CREATE POLICY attestazioni_tessere_read ON public.attestazioni_tessere_esterne FOR SELECT TO authenticated USING(public.account_corrente_abilitato() AND public.is_staff());
CREATE POLICY attestazioni_tessere_insert ON public.attestazioni_tessere_esterne FOR INSERT TO authenticated WITH CHECK(public.account_corrente_abilitato() AND public.is_staff());
CREATE FUNCTION sesto_riserva_privata.timbra_attestazione_esterna() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) OR NOT coalesce(public.account_corrente_abilitato(),false) THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 PERFORM public.blocco_tess_p321();
 IF NOT EXISTS(SELECT 1 FROM public.tesseramenti t JOIN public.enti_tesseramento_p321 e ON e.id=t.ente_id JOIN public.adesioni a ON a.id=t.adesione_id
 WHERE t.id=NEW.tessera_id AND t.revisione=NEW.revisione AND t.stato='attiva' AND t.emessa_il<=(now() AT TIME ZONE 'Europe/Rome')::date
 AND t.scade_il>=(now() AT TIME ZONE 'Europe/Rome')::date AND e.attivo AND a.stato IN ('attiva','da_perfezionare')
 AND (NOT t.numero_obbligatorio_snapshot OR nullif(btrim(t.numero_tessera),'') IS NOT NULL)) THEN RAISE EXCEPTION 'Tessera esterna non verificabile' USING ERRCODE='P3703'; END IF;
 NEW.verificata_il:=clock_timestamp();NEW.verificata_da:=auth.uid();RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION sesto_riserva_privata.timbra_attestazione_esterna() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER timbra_attestazione_esterna BEFORE INSERT ON public.attestazioni_tessere_esterne FOR EACH ROW EXECUTE FUNCTION sesto_riserva_privata.timbra_attestazione_esterna();
CREATE FUNCTION public.registra_tessera_esterna_riserva(p_ente uuid,p_riga jsonb,p_associazione text,p_riferimento text) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE ids uuid[]; v_id uuid; rev bigint;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) OR NOT coalesce(public.account_corrente_abilitato(),false) THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_riga) IS DISTINCT FROM 'object' OR p_riga->>'stato' IS DISTINCT FROM 'attiva' OR length(btrim(coalesce(p_associazione,''))) NOT BETWEEN 1 AND 200 OR length(btrim(coalesce(p_riferimento,''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Attestazione incompleta' USING ERRCODE='P3703'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(321,3701);
 ids:=public.registra_tesseramenti_p321(p_ente,jsonb_build_array(p_riga));v_id:=ids[1];
 SELECT revisione INTO rev FROM public.tesseramenti WHERE id=v_id;
 INSERT INTO public.attestazioni_tessere_esterne(tessera_id,revisione,associazione,riferimento) VALUES(v_id,rev,btrim(p_associazione),btrim(p_riferimento))
 ON CONFLICT(tessera_id,revisione) DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM public.attestazioni_tessere_esterne a WHERE a.tessera_id=v_id AND a.revisione=rev AND a.associazione=btrim(p_associazione) AND a.riferimento=btrim(p_riferimento)) THEN
  RAISE EXCEPTION 'Attestazione già registrata con dati diversi' USING ERRCODE='P3704';
 END IF;
 RETURN v_id;
END;
$fn$;
REVOKE ALL ON FUNCTION public.registra_tessera_esterna_riserva(uuid,jsonb,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.registra_tessera_esterna_riserva(uuid,jsonb,text,text) TO authenticated;
-- Preferenza autonoma: non sovrascrivere impostazioni eventualmente già registrate.
INSERT INTO public.impostazioni_promemoria(tipo,giorni_anticipo,attivo)
VALUES('riserva_corso',ARRAY[30,7,1],true) ON CONFLICT(tipo) DO NOTHING;
-- Stato tecnico per notificare una sola volta ogni nuova sospensione e regolarizzazione.
CREATE TABLE sesto_riserva_privata.stato_avvisi (
 iscrizione_id uuid PRIMARY KEY REFERENCES public.iscrizioni_corsi(id) ON DELETE CASCADE,
 sospesa boolean NOT NULL,
 episodio integer NOT NULL CHECK(episodio>=0)
);
REVOKE ALL ON sesto_riserva_privata.stato_avvisi FROM PUBLIC,anon,authenticated,service_role;
-- Data di scadenza più vicina tra prove che coprono già la prima attività prevista.
CREATE FUNCTION sesto_riserva_privata.scadenza(p_id uuid) RETURNS date
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE i public.iscrizioni_corsi%ROWTYPE; e public.edizioni_corsi%ROWTYPE; r public.regole_riserva_corso%ROWTYPE;
 oggi date:=(now() AT TIME ZONE 'Europe/Rome')::date; riferimento date; tessera date; medico date; brevetto date;
BEGIN
 SELECT * INTO i FROM public.iscrizioni_corsi WHERE id=p_id;
 SELECT * INTO e FROM public.edizioni_corsi WHERE id=i.edizione_id;
 SELECT * INTO r FROM public.regole_riserva_corso WHERE edizione_id=e.id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT greatest(oggi,least(e.inizio,coalesce(min((l.inizio AT TIME ZONE 'Europe/Rome')::date),e.inizio))) INTO riferimento
 FROM public.lezioni l WHERE l.edizione_id=e.id AND l.annullata_il IS NULL;
 SELECT max(t.scade_il) INTO tessera FROM public.adesioni a JOIN public.tesseramenti t ON t.adesione_id=a.id JOIN public.enti_tesseramento_p321 ente ON ente.id=t.ente_id
 WHERE a.persona_id=i.persona_id AND a.stagione_id=e.stagione_id AND a.stato='attiva' AND t.ente_id=r.ente_id AND ente.attivo AND t.stato='attiva'
 AND t.emessa_il<=least(oggi,riferimento) AND t.scade_il>=riferimento AND NOT EXISTS(SELECT 1 FROM public.rinnovi_tessere_programmati rp WHERE rp.tessera_id=t.id AND rp.stato='applicato' AND rp.revisione_applicata=t.revisione AND rp.decorrenza_il>riferimento)
 AND (NOT t.numero_obbligatorio_snapshot OR nullif(btrim(t.numero_tessera),'') IS NOT NULL);
 IF r.certificato_richiesto THEN
  SELECT c.scade_il INTO medico FROM public.certificati_medici c WHERE c.persona_id=i.persona_id AND c.documento_id IS NOT NULL ORDER BY c.creato_il DESC,c.id DESC LIMIT 1;
 END IF;
 IF cardinality(r.brevetti_ammessi)>0 THEN
  SELECT CASE WHEN bool_or(p.scade_il IS NULL) THEN NULL ELSE max(p.scade_il) END INTO brevetto
  FROM public.brevetti_allievi p WHERE p.persona_id=i.persona_id AND p.titolo=ANY(r.brevetti_ammessi) AND p.stato_verifica='verificato'
  AND p.ottenuto_il<=least(oggi,riferimento) AND (p.scade_il IS NULL OR p.scade_il>=riferimento) AND p.edizione_id IS DISTINCT FROM e.id;
 END IF;
 RETURN least(tessera,medico,brevetto);
END;
$fn$;
REVOKE ALL ON FUNCTION sesto_riserva_privata.scadenza(uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Routine business (non RPC prestazionale): invocabile solo dal cron già protetto.
CREATE FUNCTION public.genera_promemoria_riserve() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE n integer; oggi date:=(now() AT TIME ZONE 'Europe/Rome')::date; soglie integer[];
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'Accesso negato' USING ERRCODE='42501'; END IF;
 PERFORM public.blocco_tess_p321();
 PERFORM sesto_riserva_privata.applica_rinnovi_programmati();
 PERFORM sesto_riserva_privata.promuovi(NULL);
 SELECT array_agg(DISTINCT g ORDER BY g) INTO soglie FROM public.impostazioni_promemoria p CROSS JOIN LATERAL unnest(p.giorni_anticipo) g
 WHERE p.tipo='riserva_corso' AND p.attivo AND g BETWEEN 0 AND 365;
 IF soglie IS NULL THEN RETURN 0; END IF;
 WITH valutati AS MATERIALIZED (
  SELECT i.id,i.persona_id,i.stato,e.fine,
    least(e.inizio,coalesce((SELECT min((l.inizio AT TIME ZONE 'Europe/Rome')::date) FROM public.lezioni l WHERE l.edizione_id=e.id AND l.annullata_il IS NULL),e.inizio)) AS inizio,
    cardinality(sesto_riserva_privata.blocchi(i.id,NULL,false))>0 AS sospesa
  FROM public.iscrizioni_corsi i JOIN public.edizioni_corsi e ON e.id=i.edizione_id
  WHERE e.stato IN ('programmato','attivo') AND e.fine>=oggi AND
   (i.stato='in_attesa' AND i.riserva_autorizzata_il IS NOT NULL OR i.stato='iscritto' AND (i.riserva_autorizzata_il IS NOT NULL OR EXISTS(SELECT 1 FROM public.verifiche_riserva_corso v WHERE v.iscrizione_id=i.id)))
 ), transizioni AS (
  INSERT INTO sesto_riserva_privata.stato_avvisi AS a(iscrizione_id,sospesa,episodio)
  SELECT id,sospesa,CASE WHEN sospesa THEN 1 ELSE 0 END FROM valutati WHERE stato='iscritto'
  ON CONFLICT(iscrizione_id) DO UPDATE SET sospesa=excluded.sospesa,episodio=a.episodio+CASE WHEN excluded.sospesa THEN 1 ELSE 0 END
  WHERE a.sospesa IS DISTINCT FROM excluded.sospesa
  RETURNING iscrizione_id,sospesa,episodio
 ), scadenze AS MATERIALIZED (
  SELECT v.id,v.persona_id,v.fine,sesto_riserva_privata.scadenza(v.id) AS scade
  FROM valutati v WHERE v.stato='iscritto' AND NOT v.sospesa
 ), eventi AS (
  SELECT v.id,v.persona_id,'riserva:'||v.inizio::text||':'||x.soglia::text AS chiave,
   'Iscrizione con riserva' AS titolo,'Prima della frequenza consulta il gestionale e completa i requisiti del corso.' AS messaggio,x.soglia<=7 AS corsista
  FROM valutati v CROSS JOIN LATERAL (SELECT min(g) AS soglia FROM unnest(soglie) g WHERE g>=v.inizio-oggi) x
  WHERE v.stato='in_attesa' AND v.sospesa AND v.inizio>=oggi AND x.soglia IS NOT NULL
  UNION ALL
  SELECT s.id,s.persona_id,'scadenza:'||s.scade::text||':'||x.soglia::text,
   'Requisito del corso in scadenza','Consulta il gestionale per rinnovare i requisiti prima delle prossime attività.',x.soglia<=7
  FROM scadenze s CROSS JOIN LATERAL (SELECT min(g) AS soglia FROM unnest(soglie) g WHERE g>=s.scade-oggi) x
  WHERE s.scade>=oggi AND s.scade<s.fine AND x.soglia IS NOT NULL
  UNION ALL
  SELECT v.id,v.persona_id,CASE WHEN t.sospesa THEN 'sospensione:' ELSE 'ripristino:' END||t.episodio::text,
   CASE WHEN t.sospesa THEN 'Idoneità al corso sospesa' ELSE 'Requisiti del corso regolarizzati' END,
   CASE WHEN t.sospesa THEN 'La frequenza non è abilitata. Consulta il gestionale per verificare i requisiti.' ELSE 'I requisiti risultano nuovamente soddisfatti. Consulta il gestionale.' END,true
  FROM transizioni t JOIN valutati v ON v.id=t.iscrizione_id WHERE t.episodio>0
 ), destinatari AS (
  SELECT e.id,e.chiave,e.titolo,e.messaggio,c.utente_id FROM eventi e JOIN public.collegamenti_persone c ON c.persona_id=e.persona_id WHERE e.corsista AND c.relazione IN ('titolare','tutore')
  UNION SELECT e.id,e.chiave,e.titolo,e.messaggio,r.utente_id FROM eventi e CROSS JOIN public.ruoli_utente r WHERE r.ruolo IN ('amministratore','segreteria')
 )
 INSERT INTO public.notifiche(utente_id,tipo,riferimento,titolo,messaggio)
 SELECT DISTINCT d.utente_id,'riserva_corso',d.id::text||':'||d.chiave,d.titolo,d.messaggio
 FROM destinatari d JOIN auth.users u ON u.id=d.utente_id
 WHERE u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND NOT EXISTS(SELECT 1 FROM public.eliminazioni_account_pendenti x WHERE x.utente_id=d.utente_id)
 ON CONFLICT(utente_id,tipo,riferimento) DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END;
$fn$;
REVOKE ALL ON FUNCTION public.genera_promemoria_riserve() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.genera_promemoria_riserve() TO service_role;
COMMIT;
