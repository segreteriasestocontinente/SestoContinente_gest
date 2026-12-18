-- Un’unica migrazione additiva per il flusso di iscrizione.
begin;

create schema iscrizione_flusso_private;
revoke all on schema iscrizione_flusso_private from public, anon, authenticated;

create table iscrizione_flusso_private.anagrafiche_domande (
 richiesta_id uuid primary key references public.richieste(id) on delete restrict,
 persona_id uuid not null unique references public.persone(id) on delete restrict
);
alter table iscrizione_flusso_private.anagrafiche_domande enable row level security;

-- Il responsabile può operare solo per edizioni di cui è titolare o che gli sono assegnate come responsabile.
create function public.gestisce_didattica_iscrizioni(p_edizione uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(public.account_corrente_abilitato(),false)
 and (coalesce(public.is_staff(),false) or (coalesce(public.is_instructor(),false) and exists(
  select 1 from public.edizioni_corsi e
  join public.collegamenti_persone c on c.persona_id=e.direttore_id and c.relazione='titolare'
  join public.assegnazioni_istruttori a on a.edizione_id=e.id and a.persona_id=c.persona_id and a.ruolo='responsabile'
  where e.id=p_edizione and c.utente_id=auth.uid()
 )));
$$;
revoke all on function public.gestisce_didattica_iscrizioni(uuid) from public,anon;
grant execute on function public.gestisce_didattica_iscrizioni(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.valida_nuova_iscrizione_guidata()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_stato text;
begin
 if tg_op='UPDATE' and new.stato is not distinct from old.stato and new.persona_id is not distinct from old.persona_id and new.edizione_id is not distinct from old.edizione_id then return new; end if;
 if tg_op='UPDATE' then
  if new.persona_id is distinct from old.persona_id or new.edizione_id is distinct from old.edizione_id then
   raise exception 'Non è possibile riassegnare una iscrizione' using errcode='P3413';
  end if;
  if old.stato='concluso' and new.stato<>'concluso' then raise exception 'Iscrizione conclusa' using errcode='P3413'; end if;
 end if;
 if tg_op='INSERT' AND new.stato='concluso' AND current_user='postgres'
 AND new.note='Importazione storico corsi'
 AND EXISTS(SELECT 1 FROM public.importazioni_batch b JOIN public.importazioni_righe r ON r.batch_id=b.id
 JOIN public.persone p ON upper(p.codice_fiscale)=upper(btrim(r.dati->>'codice_fiscale'))
 JOIN public.edizioni_corsi e ON e.id=new.edizione_id
 WHERE b.id::text=current_setting('sesto.importazione_storica_p322',true) AND b.tipo='corsi' AND b.stato='anteprima'
 AND r.importato_id IS NULL AND p.id=new.persona_id AND r.dati->>'edizione_id'=new.edizione_id::text
 AND e.stato='concluso' AND e.fine<=(now() AT TIME ZONE 'Europe/Rome')::date)
 THEN RETURN NEW; END IF;
 if tg_op='INSERT' and new.stato not in ('in_attesa','iscritto') then
  raise exception 'Stato iniziale non valido' using errcode='P3413';
 end if;
 if new.stato in ('in_attesa','iscritto') then
  select e.stato into v_stato from public.edizioni_corsi e where e.id=new.edizione_id;
  if not found or v_stato not in ('programmato','attivo') then raise exception 'Edizione non aperta' using errcode='P3413'; end if;
 end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION sesto_riserva_privata.blocchi_contesto_ux(i public.iscrizioni_corsi, p_data date, p_finale boolean)
 RETURNS text[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 SELECT * INTO r FROM public.regole_riserva_corso WHERE edizione_id=e.id;
 IF NOT FOUND THEN RETURN array_append(b,'regole_non_configurate'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.enti_tesseramento_p321 ente WHERE ente.id=r.ente_id
   AND lower(btrim(ente.nome)) IN ('fipsas','federazione italiana pesca sportiva e attività subacquee'))
 AND NOT EXISTS(SELECT 1 FROM public.adesioni a JOIN public.tesseramenti t ON t.adesione_id=a.id JOIN public.enti_tesseramento_p321 ente ON ente.id=t.ente_id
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
 AND NOT EXISTS(
  SELECT 1 FROM iscrizione_flusso_private.anagrafiche_domande l
  JOIN public.richieste q ON q.id=l.richiesta_id JOIN public.persone p ON p.id=l.persona_id
  WHERE l.persona_id=i.persona_id AND q.stato IN ('inviata','in_verifica','integrazione_richiesta','approvata')
  AND (q.persona_id IS NULL OR q.persona_id=l.persona_id)
  AND (q.codice_fiscale,q.data_nascita,q.nome,q.cognome)=(p.codice_fiscale,p.data_nascita,p.nome,p.cognome)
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
$function$;

REVOKE ALL ON FUNCTION sesto_riserva_privata.blocchi_contesto_ux(public.iscrizioni_corsi,date,boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION sesto_riserva_privata.blocchi(p_id uuid, p_data date DEFAULT NULL::date, p_finale boolean DEFAULT false)
 RETURNS text[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE i public.iscrizioni_corsi%ROWTYPE;
BEGIN
 SELECT * INTO i FROM public.iscrizioni_corsi WHERE id=p_id;
 IF NOT FOUND THEN RETURN ARRAY['dati_non_verificabili']; END IF;
 RETURN sesto_riserva_privata.blocchi_contesto_ux(i,p_data,p_finale);
END;
$function$;

CREATE OR REPLACE FUNCTION public.proteggi_iscrizione_riserva()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE staff boolean:=auth.uid() IS NOT NULL AND public.gestisce_didattica_iscrizioni(coalesce(NEW.edizione_id,OLD.edizione_id));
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
  )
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
$function$;

CREATE OR REPLACE FUNCTION sesto_riserva_privata.timbra_verifica()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  IF NOT EXISTS(SELECT 1 FROM public.iscrizioni_corsi i WHERE i.id=NEW.iscrizione_id AND public.gestisce_didattica_iscrizioni(i.edizione_id)) THEN RAISE EXCEPTION 'Verifica non autorizzata per il corso' USING ERRCODE='42501'; END IF;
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
$function$;


-- Stato associativo documentato dal libro e dall’esito CdA.
create function public.stati_ratifica_domande(p_domande uuid[])
returns table(richiesta_id uuid, stato_associativo text, data_ratifica date)
language sql stable security definer set search_path='' as $$
 select r.id,
  case when r.stato='bozza' then 'bozza'
       when es.esito='respinta' or r.stato='respinta' then 'respinta'
       when q.id is not null and q.cessata_il is null then 'socio_attivo'
       when q.id is not null then 'cessata'
       else 'in_attesa_ratifica' end,
  es.data_delibera
 from public.richieste r
 left join lateral (
  select x.esito, x.qualifica_id, d.data_delibera
  from public.cda_esiti_domande x join public.cda_deliberazioni d on d.id=x.delibera_id
  where x.richiesta_id=r.id and x.persona_id=r.persona_id
  order by d.data_delibera desc,d.registrata_il desc,x.id desc limit 1
 ) es on true
 left join public.qualifiche_associative q on q.id=es.qualifica_id and q.persona_id=r.persona_id
 where r.id=any(p_domande) and coalesce(cardinality(p_domande),0)<=100
 and auth.uid() is not null and public.account_corrente_abilitato()
 and (r.utente_id=auth.uid() or public.is_staff());
$$;
revoke all on function public.stati_ratifica_domande(uuid[]) from public,anon;
grant execute on function public.stati_ratifica_domande(uuid[]) to authenticated;

-- L'anagrafica didattica provvisoria non assegna alcun ruolo, collegamento account o adesione.
-- Un codice fiscale già presente va riconciliato dalla segreteria con la funzione di approvazione esistente.
create function public.assegna_allievo_didattica(p_edizione uuid,p_persona uuid,p_domanda uuid,p_cf text,p_motivo text,p_note text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare r public.richieste%rowtype; i public.iscrizioni_corsi%rowtype; v_persona uuid; v_id uuid;
begin
 if auth.uid() is null or not public.gestisce_didattica_iscrizioni(p_edizione) then
  raise exception 'Corso non autorizzato' using errcode='42501';
 end if;
 if length(p_note)>2000 or num_nonnulls(p_persona,p_domanda,nullif(btrim(p_cf),''))<>1 or (p_persona is not null and not public.is_staff()) then
  raise exception 'Selezionare un solo allievo' using errcode='22023';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(321,3701);
 if p_domanda is not null then
  select * into r from public.richieste where id=p_domanda for update nowait;
  if not found or r.stato not in ('inviata','in_verifica','integrazione_richiesta','approvata')
    or (r.corso_edizione_id is distinct from p_edizione and not (public.is_staff() and r.corso_edizione_id is null)) then
   raise exception 'Domanda non disponibile per il corso' using errcode='P3427';
  end if;
  v_persona:=r.persona_id;
  if v_persona is null then
   select l.persona_id into v_persona from iscrizione_flusso_private.anagrafiche_domande l
   join public.persone p on p.id=l.persona_id
   where l.richiesta_id=r.id and (p.codice_fiscale,p.data_nascita,p.nome,p.cognome)
    =(r.codice_fiscale,r.data_nascita,r.nome,r.cognome);
   if not found then
    if r.codice_fiscale is null or exists(select 1 from public.persone p where upper(btrim(p.codice_fiscale))=upper(btrim(r.codice_fiscale)))
     or exists(select 1 from iscrizione_flusso_private.anagrafiche_domande l where l.richiesta_id=r.id) then
     raise exception 'Identità da verificare in segreteria' using errcode='P3428';
    end if;
    insert into public.persone(nome,cognome,codice_fiscale,data_nascita,luogo_nascita,provincia_nascita,stato_nascita,sesso_cf,codice_catastale_nascita,indirizzo,cap,comune,telefono)
    values(r.nome,r.cognome,r.codice_fiscale,r.data_nascita,r.luogo_nascita,r.provincia_nascita,r.stato_nascita,r.sesso_cf,r.codice_catastale_nascita,r.indirizzo,r.cap,r.comune,r.telefono)
    returning id into v_persona;
    insert into iscrizione_flusso_private.anagrafiche_domande values(r.id,v_persona);
   end if;
  end if;
 elsif p_cf is not null then
  if upper(btrim(p_cf)) !~ '^[A-Z0-9]{16}$' then raise exception 'Identificativo non valido' using errcode='22023'; end if;
  select id into v_persona from public.persone where upper(btrim(codice_fiscale))=upper(btrim(p_cf));
 else
  v_persona:=p_persona;
 end if;
 if v_persona is null then raise exception 'Allievo non disponibile' using errcode='P3427'; end if;
 if not exists(select 1 from public.edizioni_corsi e where e.id=p_edizione and e.stato in ('programmato','attivo')
  and e.direttore_id is distinct from v_persona)
  or exists(select 1 from public.assegnazioni_istruttori a where a.edizione_id=p_edizione and a.persona_id=v_persona) then
  raise exception 'Assegnazione incompatibile' using errcode='P3413';
 end if;
 select * into i from public.iscrizioni_corsi where edizione_id=p_edizione and persona_id=v_persona;
 if found then
  if i.stato in ('in_attesa','iscritto') then return i.id; end if;
  raise exception 'Esiste già una iscrizione storica per il corso' using errcode='P3413';
 end if;
 v_id:=gen_random_uuid();
 if exists(select 1 from public.qualifiche_istruttori q where q.persona_id=v_persona) then
  if not public.is_staff() or coalesce(length(btrim(p_motivo)),0) not between 5 and 500 then
   raise exception 'Deroga istruttore riservata alla segreteria' using errcode='P3521';
  end if;
  insert into public.deroghe_iscrizioni_corsi(iscrizione_id,motivo) values(v_id,btrim(p_motivo));
 end if;
 insert into public.iscrizioni_corsi(id,edizione_id,persona_id,stato,riserva_autorizzata_il,note)
 values(v_id,p_edizione,v_persona,'in_attesa',clock_timestamp(),p_note);
 if p_domanda is not null then
  insert into public.eventi_pratica(richiesta_id,attore_id,evento)
  values(p_domanda,auth.uid(),'preiscrizione_corso_registrata');
 end if;
 return v_id;
end $$;
revoke all on function public.assegna_allievo_didattica(uuid,uuid,uuid,text,text,text) from public,anon;
grant execute on function public.assegna_allievo_didattica(uuid,uuid,uuid,text,text,text) to authenticated;

create or replace function public.registra_preiscrizione_corso(p_richiesta uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_edizione uuid;
begin
 select corso_edizione_id into v_edizione from public.richieste where id=p_richiesta;
 if v_edizione is null then raise exception 'Pre-iscrizione non disponibile' using errcode='P3427'; end if;
 return public.assegna_allievo_didattica(v_edizione,null,p_richiesta,null,null);
end $$;

create or replace view public.preiscrizioni_corsi_visibili with (security_barrier=true) as
select r.id as richiesta_id,r.corso_edizione_id as edizione_id,coalesce(r.persona_id,l.persona_id) as persona_id,
 r.nome,r.cognome,r.stato as stato_domanda,r.inviata_il,i.id as iscrizione_id,i.stato as stato_iscrizione
from public.richieste r
left join iscrizione_flusso_private.anagrafiche_domande l on l.richiesta_id=r.id
left join public.iscrizioni_corsi i on i.persona_id=coalesce(r.persona_id,l.persona_id) and i.edizione_id=r.corso_edizione_id
where r.corso_edizione_id is not null
 and r.stato in ('inviata','in_verifica','integrazione_richiesta','approvata')
 and public.account_corrente_abilitato()
 and (public.is_staff() or public.insegna_edizione(r.corso_edizione_id));

create function public.verifica_allievo_didattica(p_iscrizione uuid,p_tutore boolean)
returns text language plpgsql security definer set search_path='' as $$
declare i public.iscrizioni_corsi%rowtype;
begin
 perform pg_catalog.pg_advisory_xact_lock(321,3701);
 select * into i from public.iscrizioni_corsi where id=p_iscrizione for update;
 if not found or auth.uid() is null or not public.gestisce_didattica_iscrizioni(i.edizione_id) then
  raise exception 'Verifica non autorizzata' using errcode='42501';
 end if;
 if i.stato='in_attesa' and i.riserva_autorizzata_il is null then
  update public.iscrizioni_corsi set riserva_autorizzata_il=clock_timestamp() where id=i.id;
 end if;
 insert into public.verifiche_riserva_corso(iscrizione_id,tutore_verificato,requisiti_specifici_verificati)
 values(i.id,p_tutore,true)
 on conflict (iscrizione_id) do update set
 tutore_verificato=excluded.tutore_verificato,requisiti_specifici_verificati=true;
 return (select stato::text from public.iscrizioni_corsi where id=i.id);
end $$;
revoke all on function public.verifica_allievo_didattica(uuid,boolean) from public,anon;
grant execute on function public.verifica_allievo_didattica(uuid,boolean) to authenticated;

create function public.crea_edizione_istruttore(p_corso uuid,p_stagione uuid,p_nome text,p_inizio date,p_fine date,p_note text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_persona uuid; v_id uuid;
begin
 if auth.uid() is null or not (public.account_corrente_abilitato() and public.is_instructor()) then
  raise exception 'Creazione non autorizzata' using errcode='42501';
 end if;
 select c.persona_id into strict v_persona
 from public.collegamenti_persone c
 where c.utente_id=auth.uid() and c.relazione='titolare'
 and exists(select 1 from public.qualifiche_istruttori q where q.persona_id=c.persona_id);
 if coalesce(length(btrim(p_nome)),0) not between 1 and 160 or length(p_note)>2000
  or not exists(select 1 from public.stagioni s where s.id=p_stagione and s.attiva and p_inizio>=s.dal and p_fine<=s.al and p_inizio<=p_fine) then
  raise exception 'Dati del corso non validi' using errcode='22023';
 end if;
 insert into public.edizioni_corsi(corso_id,stagione_id,nome,inizio,fine,direttore_id,note,stato)
 values(p_corso,p_stagione,btrim(p_nome),p_inizio,p_fine,v_persona,p_note,'programmato')
 returning id into v_id;
 return v_id;
end $$;
revoke all on function public.crea_edizione_istruttore(uuid,uuid,text,date,date,text) from public,anon;
grant execute on function public.crea_edizione_istruttore(uuid,uuid,text,date,date,text) to authenticated;

create function public.configura_edizione_istruttore(p_edizione uuid,p_nome text,p_note text,p_stato_atteso text,p_attiva boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if auth.uid() is null or not public.gestisce_didattica_iscrizioni(p_edizione) then
  raise exception 'Corso non autorizzato' using errcode='42501';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(321,3701);
 if coalesce(length(btrim(p_nome)),0) not between 1 and 160 or length(p_note)>2000
  or p_stato_atteso not in ('attivo','programmato') then
  raise exception 'Dati del corso non validi' using errcode='22023';
 end if;
 update public.edizioni_corsi set nome=btrim(p_nome),note=p_note,
 stato=case when p_attiva and stato='programmato' then 'attivo' else stato end
 where id=p_edizione and stato::text=p_stato_atteso returning id into v_id;
 if not found then raise exception 'Corso modificato nel frattempo' using errcode='40001'; end if;
 return v_id;
end $$;
revoke all on function public.configura_edizione_istruttore(uuid,text,text,text,boolean) from public,anon;
grant execute on function public.configura_edizione_istruttore(uuid,text,text,text,boolean) to authenticated;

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
    select l.persona_id into v_persona_id
    from iscrizione_flusso_private.anagrafiche_domande l join public.persone p on p.id=l.persona_id
    where l.richiesta_id=v_r.id
    and (p.codice_fiscale,p.data_nascita,p.nome,p.cognome)=(v_r.codice_fiscale,v_r.data_nascita,v_r.nome,v_r.cognome)
    and not exists(select 1 from public.collegamenti_persone c where c.persona_id=p.id);
    select email into v_email from auth.users where id=v_r.utente_id;
    v_minore := v_r.data_nascita > (current_date - interval '18 years')::date;
    if v_persona_id is null then
      if exists(select 1 from iscrizione_flusso_private.anagrafiche_domande l where l.richiesta_id=p_id) then
        raise exception 'Anagrafica didattica da riconciliare prima dell’approvazione' using errcode='P3428';
      end if;
      -- Non collegare mai automaticamente una pratica a un omonimo o CF esistente:
      -- la segreteria deve risolvere esplicitamente ogni duplicazione.
      if (v_r.codice_fiscale is not null and exists (
        select 1 from public.persone where upper(codice_fiscale)=upper(v_r.codice_fiscale)
      )) or exists (
        select 1 from public.persone where lower(nome)=lower(v_r.nome)
          and lower(cognome)=lower(v_r.cognome) and data_nascita=v_r.data_nascita
      ) then raise exception 'Anagrafica potenzialmente duplicata: approvazione bloccata'; end if;
  
      insert into public.persone(nome,cognome,data_nascita,luogo_nascita,codice_fiscale,
        indirizzo,cap,comune,email,telefono)
      values(v_r.nome,v_r.cognome,v_r.data_nascita,v_r.luogo_nascita,v_r.codice_fiscale,
        v_r.indirizzo,v_r.cap,v_r.comune,case when not v_minore then v_email end,v_r.telefono)
      returning id into v_persona_id;
  
    else
      update public.persone set email=case when not v_minore then v_email end,
        indirizzo=v_r.indirizzo,cap=v_r.cap,comune=v_r.comune,telefono=v_r.telefono
      where id=v_persona_id;
    end if;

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
$function$
;


create function public.anagrafica_provvisoria_domanda(p_domanda uuid)
returns uuid language sql stable security definer set search_path='' as $$
 select l.persona_id
 from iscrizione_flusso_private.anagrafiche_domande l
 join public.richieste r on r.id=l.richiesta_id join public.persone p on p.id=l.persona_id
 where l.richiesta_id=p_domanda and public.is_staff() and public.account_corrente_abilitato()
 and (p.codice_fiscale,p.data_nascita,p.nome,p.cognome)=(r.codice_fiscale,r.data_nascita,r.nome,r.cognome)
 and not exists(select 1 from public.collegamenti_persone c where c.persona_id=p.id);
$$;
revoke all on function public.anagrafica_provvisoria_domanda(uuid) from public,anon;
grant execute on function public.anagrafica_provvisoria_domanda(uuid) to authenticated;

create function public.stati_allievi_iscrizione(p_edizione uuid)
returns table(iscrizione_id uuid,persona_id uuid,nome text,cognome text,stato_associativo text,stato_fipsas text,
 numero text,emessa date,scade date,revisione bigint,puo_registrare boolean,scadenza_manuale boolean)
language sql stable security definer set search_path='' as $$
 select i.id,i.persona_id,p.nome,p.cognome,
 case when exists(select 1 from public.qualifiche_associative q where q.persona_id=p.id and q.cessata_il is null) then 'socio_attivo'
      when exists(select 1 from public.cda_esiti_domande x where x.persona_id=p.id and x.esito='respinta') then 'respinta'
      when exists(select 1 from public.richieste r
       left join iscrizione_flusso_private.anagrafiche_domande l on l.richiesta_id=r.id
       where (r.persona_id=p.id or l.persona_id=p.id) and r.stato in ('inviata','in_verifica','integrazione_richiesta','approvata')) then 'in_attesa_ratifica'
      else 'non_acquisito' end,
 case when t.id is null then 'assente'
      when t.scade_il<(now() at time zone 'Europe/Rome')::date then 'scaduta'
      when t.stato='attiva' and t.emessa_il<=(now() at time zone 'Europe/Rome')::date and nullif(btrim(t.numero_tessera),'') is not null then 'valida'
      when t.stato='sospesa' then 'sospesa' else 'da_completare' end,
 case when public.is_staff() then t.numero_tessera end,
 case when public.is_staff() then t.emessa_il end,
 case when public.is_staff() then t.scade_il end,
 case when public.is_staff() then t.revisione end,
 public.is_staff() and f.attivo is true and a.stato in ('attiva','da_perfezionare'),
 f.regola_scadenza='manuale'
 from public.iscrizioni_corsi i join public.persone p on p.id=i.persona_id
 join public.edizioni_corsi e on e.id=i.edizione_id
 left join public.adesioni a on a.persona_id=p.id and a.stagione_id=e.stagione_id
 left join lateral (select * from public.enti_tesseramento_p321 f where
  lower(btrim(f.nome)) in ('fipsas','federazione italiana pesca sportiva e attività subacquee')
  order by f.attivo desc,(lower(btrim(f.nome))='fipsas') desc,f.id limit 1) f on true
 left join public.tesseramenti t on t.adesione_id=a.id and t.ente_id=f.id
 where i.edizione_id=p_edizione and public.account_corrente_abilitato()
 and (public.is_staff() or (public.is_instructor() and public.insegna_edizione(p_edizione)));
$$;
revoke all on function public.stati_allievi_iscrizione(uuid) from public,anon;
grant execute on function public.stati_allievi_iscrizione(uuid) to authenticated;

create function public.salva_fipsas_allievo(p_iscrizione uuid,p_numero text,p_emessa date,p_scade date,p_revisione bigint,p_operazione uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare a public.adesioni%rowtype; i public.iscrizioni_corsi%rowtype; s public.stagioni%rowtype;
 f public.enti_tesseramento_p321%rowtype; t public.tesseramenti%rowtype;
 v_scade date; v_stato text; v_oggi date:=(now() at time zone 'Europe/Rome')::date;
begin
 if auth.uid() is null or not (public.account_corrente_abilitato() and public.is_staff()) then
  raise exception 'Tesseramento riservato alla segreteria' using errcode='42501';
 end if;
 if coalesce(length(btrim(p_numero)),0) not between 1 and 200 or p_emessa is null or p_emessa>v_oggi or p_operazione is null then
  raise exception 'Numero o data di emissione non validi' using errcode='P3703';
 end if;
 perform public.blocco_tess_p321();
 select * into strict i from public.iscrizioni_corsi where id=p_iscrizione;
 select s0.* into strict s from public.stagioni s0 join public.edizioni_corsi e on e.stagione_id=s0.id where e.id=i.edizione_id;
 select * into a from public.adesioni where persona_id=i.persona_id and stagione_id=s.id and stato in ('attiva','da_perfezionare');
 if not found then raise exception 'Posizione associativa stagionale assente' using errcode='P3703'; end if;
 select * into f from public.enti_tesseramento_p321 where attivo
 and lower(btrim(nome)) in ('fipsas','federazione italiana pesca sportiva e attività subacquee')
 order by (lower(btrim(nome))='fipsas') desc,id limit 1;
 if not found then raise exception 'Ente FIPSAS non configurato' using errcode='P3703'; end if;
 select * into t from public.tesseramenti where ente_id=f.id and adesione_id=a.id for update;
 v_scade:=case
  when f.regola_scadenza='manuale' then coalesce(p_scade,case when t.emessa_il=p_emessa then t.scade_il end)
  when t.emessa_il=p_emessa and t.scade_il is not null then t.scade_il
  when f.regola_scadenza='fine_stagione' then s.al
  when f.regola_scadenza='giorni' then p_emessa+f.giorni_validita-1
 end;
 if v_scade is null or v_scade<p_emessa then raise exception 'Scadenza non valida' using errcode='P3703'; end if;
 if t.stato='sospesa' then raise exception 'Gestire la sospensione dal registro tesseramenti' using errcode='P3703'; end if;
 v_stato:=case when v_scade<v_oggi then 'scaduta' else 'attiva' end;
 if t.id is not null then
  if (t.numero_tessera,t.emessa_il,t.scade_il,t.stato)=(btrim(p_numero),p_emessa,v_scade,v_stato) then return t.id; end if;
  return public.aggiorna_tesseramento_p321(t.id,p_revisione,a.id,t.ente,p_numero,p_emessa,v_scade,v_stato,t.note);
 end if;
 if p_revisione is not null then raise exception 'Revisione non corrente' using errcode='P3701'; end if;
 return (public.registra_tesseramenti_p321(f.id,jsonb_build_array(jsonb_build_object(
  'richiesta_id',p_operazione,'adesione_id',a.id,'numero',p_numero,'emessa',p_emessa,'scade',v_scade,'stato',v_stato))))[1];
end $$;
revoke all on function public.salva_fipsas_allievo(uuid,text,date,date,bigint,uuid) from public,anon;
grant execute on function public.salva_fipsas_allievo(uuid,text,date,date,bigint,uuid) to authenticated;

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
 -- Supporta anche la schermata precedente dopo un eventuale ripristino del sito.
 IF public.anagrafica_provvisoria_domanda(p_id)=p_persona THEN
  PERFORM public.valuta_domanda(p_id,'approvata',NULL,p_nota_interna,p_verifiche_confermate);
  RETURN;
 END IF;
 IF EXISTS(SELECT 1 FROM iscrizione_flusso_private.anagrafiche_domande l WHERE l.richiesta_id=p_id) THEN
  RAISE EXCEPTION 'Anagrafica didattica da riconciliare prima dell’approvazione' USING ERRCODE='P3428';
 END IF;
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

commit;
