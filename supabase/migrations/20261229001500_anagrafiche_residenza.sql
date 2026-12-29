-- Aggiornamento atomico. Nessun aggiornamento massivo, nessuna modifica alle policy.
begin;
set local lock_timeout='4s';
alter table public.richieste add column provincia_residenza varchar(2), add column stato_residenza varchar(100), add column civico varchar(20);
alter table public.persone add column civico varchar(20), alter column stato_residenza type varchar(100);

CREATE OR REPLACE FUNCTION public.guard_fascia_recapiti_personali()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if current_user='authenticated' and not public.is_staff() then
  if not public.owns_person(old.id) or
     (to_jsonb(new)-array['telefono','indirizzo','civico','cap','comune','provincia_residenza','stato_residenza','email']) is distinct from
     (to_jsonb(old)-array['telefono','indirizzo','civico','cap','comune','provincia_residenza','stato_residenza','email']) then
   raise exception 'Modifica anagrafica riservata alla verifica della segreteria' using errcode='42501';
  end if;
  if length(coalesce(new.telefono,''))>30 or length(coalesce(new.indirizzo,''))>250
     or length(coalesce(new.cap,''))>10 or length(coalesce(new.comune,''))>100
     or length(coalesce(new.email,''))>254
     or (new.email is not null and new.email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
     or (new.provincia_residenza is not null and new.provincia_residenza !~ '^[A-Z]{2}$')
     or length(coalesce(new.stato_residenza,''))>100 or length(coalesce(new.civico,''))>20 then
   raise exception 'Recapiti non validi' using errcode='22023';
  end if;
 end if;
 return new;
end $function$;
CREATE OR REPLACE FUNCTION public.trasferisci_nascita_domanda_v13()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF OLD.stato IS DISTINCT FROM NEW.stato AND NEW.stato='approvata' AND NEW.persona_id IS NOT NULL
 AND (NEW.stato_nascita IS NOT NULL OR NEW.stato_residenza IS NOT NULL) THEN
 -- Il collegamento esplicito a una scheda storica non deve mescolare due indirizzi.
 -- Completa solo le parti mancanti quando tutte le parti note sono compatibili.
 IF NEW.stato_residenza IS NOT NULL THEN
  UPDATE public.persone p SET
   indirizzo=case when nullif(btrim(p.indirizzo),'') is null then NEW.indirizzo else p.indirizzo end,
   civico=case when nullif(btrim(p.civico),'') is null then NEW.civico else p.civico end,
   cap=case when nullif(btrim(p.cap),'') is null then NEW.cap else p.cap end,
   comune=case when nullif(btrim(p.comune),'') is null then NEW.comune else p.comune end,
   provincia_residenza=case when nullif(btrim(p.provincia_residenza),'') is null then NEW.provincia_residenza else p.provincia_residenza end,
   stato_residenza=case when nullif(btrim(p.stato_residenza),'') is null then NEW.stato_residenza else p.stato_residenza end
  WHERE p.id=NEW.persona_id
   AND (nullif(btrim(p.indirizzo),'') is null or nullif(btrim(p.comune),'') is null
    or nullif(btrim(p.stato_residenza),'') is null
    or (nullif(btrim(p.civico),'') is null and NEW.civico is not null)
    or (nullif(btrim(p.cap),'') is null and NEW.cap is not null)
    or (nullif(btrim(p.provincia_residenza),'') is null and NEW.provincia_residenza is not null))
   AND NOT EXISTS (
    SELECT 1 FROM (VALUES (p.indirizzo,NEW.indirizzo),(p.civico,NEW.civico),(p.cap,NEW.cap),
     (p.comune,NEW.comune),(p.provincia_residenza,NEW.provincia_residenza),(p.stato_residenza,NEW.stato_residenza)
    ) AS parte(archivio,domanda)
    WHERE nullif(btrim(archivio),'') IS NOT NULL
      AND upper(btrim(archivio)) IS DISTINCT FROM upper(btrim(domanda))
   );
 END IF;
 UPDATE public.persone SET
  provincia_nascita=coalesce(provincia_nascita,NEW.provincia_nascita),
  stato_nascita=coalesce(stato_nascita,NEW.stato_nascita),
  sesso_cf=coalesce(sesso_cf,NEW.sesso_cf),
  codice_catastale_nascita=coalesce(codice_catastale_nascita,NEW.codice_catastale_nascita)
 WHERE id=NEW.persona_id;
 END IF;
 RETURN NEW;
END $function$;

-- Le versioni storiche continuano ad esigere il CAP italiano. V21 dichiara lo
-- Stato soltanto per la durata della chiamata annidata, senza salvare CAP fittizi.
-- Evita di sostituire intere funzioni di altri moduli o di mutarne gli ACL.
do $migration$
declare d text; patch record; updated text;
begin
 for patch in select * from (values
 ('public.salva_domanda(text,text,date,text,text,text,text,text,text,text,text,text,boolean,boolean)',
  $$length(btrim(coalesce(p_cap,''))) < 4$$,
  $$(coalesce(nullif(current_setting('sesto.stato_residenza',true),''),'ITALIA') in ('ITALIA','IT') and length(btrim(coalesce(p_cap,''))) < 4)$$),
 -- Creazione o aggiornamento della scheda provvisoria della stessa pratica.
 ('public.valuta_domanda(uuid,text,text,text,boolean)',
  'indirizzo,cap,comune,email,telefono)','indirizzo,civico,cap,comune,provincia_residenza,stato_residenza,email,telefono)'),
 ('public.valuta_domanda(uuid,text,text,text,boolean)',
  'v_r.indirizzo,v_r.cap,v_r.comune,case when not v_minore then v_email end,v_r.telefono)',
  'v_r.indirizzo,v_r.civico,v_r.cap,v_r.comune,v_r.provincia_residenza,v_r.stato_residenza,case when not v_minore then v_email end,v_r.telefono)'),
 ('public.valuta_domanda(uuid,text,text,text,boolean)',
  'indirizzo=v_r.indirizzo,cap=v_r.cap,comune=v_r.comune,telefono=v_r.telefono',
  'indirizzo=v_r.indirizzo,civico=v_r.civico,cap=v_r.cap,comune=v_r.comune,provincia_residenza=v_r.provincia_residenza,stato_residenza=v_r.stato_residenza,telefono=v_r.telefono'),
 ('public.assegna_allievo_didattica(uuid,uuid,uuid,text,text,text)',
  'indirizzo,cap,comune,telefono)','indirizzo,civico,cap,comune,provincia_residenza,stato_residenza,telefono)'),
 ('public.assegna_allievo_didattica(uuid,uuid,uuid,text,text,text)',
  'r.indirizzo,r.cap,r.comune,r.telefono)','r.indirizzo,r.civico,r.cap,r.comune,r.provincia_residenza,r.stato_residenza,r.telefono)'),
 ('cda14_private.err003_snapshot_anagrafica()', $$'cap',p.cap,'comune',p.comune$$,
  $$'civico',p.civico,'cap',p.cap,'comune',p.comune,'provincia_residenza',p.provincia_residenza,'stato_residenza',p.stato_residenza$$),
 ('cda14_private.fonte_agenda_ammissioni(uuid)', $$'cap',p.cap,'comune',p.comune$$,
  $$'civico',p.civico,'cap',p.cap,'comune',p.comune,'provincia_residenza',p.provincia_residenza,'stato_residenza',p.stato_residenza$$),
 ('cda14_private.coda_ammissioni(uuid)','p.indirizzo,p.cap,p.comune','p.indirizzo,p.civico,p.cap,p.comune,p.provincia_residenza,p.stato_residenza')
 ) as p(signature,source,replacement) loop
  d:=pg_get_functiondef(patch.signature::regprocedure);
  if array_length(string_to_array(d,patch.source),1) is distinct from 2 then
   raise exception 'Controllare la versione della funzione %',patch.signature;
  end if;
  updated:=replace(d,patch.source,patch.replacement);
  execute updated;
 end loop;
end $migration$;

-- Stessi controlli di accesso, concorrenza, consensi e corso della v20.
-- La vecchia colonna ente_appartenenza_id resta intatta.
CREATE OR REPLACE FUNCTION public.salva_domanda_v21(p_nome text, p_cognome text, p_data_nascita date, p_luogo_nascita text, p_codice_fiscale text, p_indirizzo text, p_cap text, p_comune text, p_telefono text, p_nome_tutore text, p_cognome_tutore text, p_parentela_tutore text, p_flag_statuto boolean, p_flag_privacy boolean, p_flag_immagini boolean, p_versione_statuto text, p_versione_privacy text, p_invia boolean, p_provincia_nascita text, p_stato_nascita text, p_sesso_cf text, p_versione_immagini text, p_emergenza_nome text, p_emergenza_telefono text, p_scelta_attesa bigint, p_provincia_residenza text, p_stato_residenza text, p_civico text, p_codice_catastale_nascita text, p_corso_edizione_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_prior public.richieste%rowtype; v_test boolean; v_pending boolean; v_choice bigint; v_result uuid; v_had_prior boolean default false;
begin
 v_pending:=public.registrazione_da_completare();
 if v_pending then
  if p_invia is not true or not exists(select 1 from auth.users u where u.id=auth.uid() and u.email_confirmed_at is not null
   and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()))
   or exists(select 1 from public.eliminazioni_account_pendenti e where e.utente_id=auth.uid())
  then raise exception 'Registrazione incompleta' using errcode='42501'; end if;
  perform set_config('sesto.registrazione_finalizzazione',auth.uid()::text,true);
 end if;
 if not public.account_corrente_abilitato() then raise exception 'Accesso negato' using errcode='42501'; end if;
 v_test:=coalesce(p_versione_statuto like 'TEST-COLLAUDO-%',false);
 if v_test is distinct from coalesce(p_versione_privacy like 'TEST-COLLAUDO-%',false)
 or v_test is distinct from coalesce(p_versione_immagini like 'TEST-COLLAUDO-%',false) then
  raise exception 'Dichiarazioni di modalita diversa' using errcode='P3509';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,19));
 select * into v_prior from public.richieste where utente_id=auth.uid();
 v_had_prior:=found;
 if v_had_prior and (v_prior.versione_statuto is not null or v_prior.versione_privacy is not null)
 and (coalesce(v_prior.versione_statuto like 'TEST-COLLAUDO-%',false) or coalesce(v_prior.versione_privacy like 'TEST-COLLAUDO-%',false)) is distinct from v_test then
  raise exception 'Non convertire pratica reale e collaudo' using errcode='P3509';
 end if;
 if length(trim(coalesce(p_stato_residenza,''))) not between 2 and 100
    or length(coalesce(p_cap,''))>10 or length(coalesce(p_civico,''))>20
    or (p_codice_catastale_nascita is not null and p_codice_catastale_nascita !~ '^[A-Z][0-9]{3}$')
    or (upper(trim(p_stato_residenza)) in ('ITALIA','IT') and
       (coalesce(p_provincia_residenza,'') !~ '^[A-Z]{2}$' or p_provincia_residenza='EE' or length(trim(coalesce(p_cap,'')))<4))
    or (upper(trim(p_stato_residenza)) not in ('ITALIA','IT') and coalesce(p_provincia_residenza,'EE')<>'EE')
 then raise exception 'Residenza non valida' using errcode='23514'; end if;
 if p_corso_edizione_id is not null
 and (not v_had_prior or v_prior.corso_edizione_id is distinct from p_corso_edizione_id)
 and not exists(select 1 from public.edizioni_corsi e where e.id=p_corso_edizione_id and e.stato in ('programmato','attivo')) then
  raise exception 'Edizione del corso non selezionabile' using errcode='P3427';
 end if;
 if v_pending then
  select id into v_choice from public.scelte_iscrizione where utente_id=auth.uid() and tipo='immagini' order by id desc limit 1;
 else v_choice:=p_scelta_attesa; end if;
 perform public.registra_scelta_verificata(p_flag_immagini,p_versione_immagini,v_choice,'domanda');
 perform set_config('sesto.stato_residenza',upper(trim(p_stato_residenza)),true);
 v_result:=public.salva_domanda_v19(p_nome,p_cognome,p_data_nascita,p_luogo_nascita,p_codice_fiscale,p_indirizzo,p_cap,p_comune,p_telefono,p_nome_tutore,p_cognome_tutore,p_parentela_tutore,p_flag_statuto,p_flag_privacy,null,p_versione_statuto,p_versione_privacy,p_invia,p_provincia_nascita,p_stato_nascita,p_sesso_cf,p_versione_immagini,p_emergenza_nome,p_emergenza_telefono);
 perform set_config('sesto.stato_residenza','',true);
 update public.richieste set provincia_residenza=p_provincia_residenza, stato_residenza=upper(trim(p_stato_residenza)),
 civico=nullif(upper(trim(p_civico)),''),codice_catastale_nascita=p_codice_catastale_nascita,corso_edizione_id=p_corso_edizione_id
 where id=v_result and utente_id=auth.uid();
 if not found then raise exception 'Domanda non collegabile' using errcode='42501'; end if;
 if v_pending and not exists(select 1 from public.richieste where id=v_result and utente_id=auth.uid() and stato<>'bozza')
 then raise exception 'Domanda non trasmessa' using errcode='42501'; end if;
 return v_result;
end $function$;
revoke all on function public.salva_domanda_v21(text, text, date, text, text, text, text, text, text, text, text, text, boolean, boolean, boolean, text, text, boolean, text, text, text, text, text, text, bigint, text, text, text, text, uuid) from public,anon,service_role;
grant execute on function public.salva_domanda_v21(text, text, date, text, text, text, text, text, text, text, text, text, boolean, boolean, boolean, text, text, boolean, text, text, text, text, text, text, bigint, text, text, text, text, uuid) to authenticated;
notify pgrst,'reload schema';
commit;
