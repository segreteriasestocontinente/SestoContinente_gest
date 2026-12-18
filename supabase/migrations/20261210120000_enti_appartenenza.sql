-- ERR-003: enti di appartenenza, distinti dagli enti emittenti dei tesseramenti.
-- Migrazione additiva: la firma salva_domanda_v20 esistente resta disponibile.
-- Rollback congiunto codice/schema: ripristinare il chiamante a 25 argomenti,
-- eliminare l'overload a 26 argomenti, la colonna richieste.ente_appartenenza_id,
-- le policy e infine tabella e funzione di autorizzazione introdotti qui.
begin;

create function public.normalizza_ente_appartenenza(text) returns text
language sql immutable strict parallel safe set search_path='' as $$
 select lower(btrim(regexp_replace($1,'[[:space:]]+',' ','g')))
$$;
revoke all on function public.normalizza_ente_appartenenza(text) from public,anon;
-- Necessario per valutare le colonne generate durante gli INSERT autenticati.
grant execute on function public.normalizza_ente_appartenenza(text) to authenticated;

create table public.enti_appartenenza (
 id uuid primary key default gen_random_uuid(),
 nome text not null check (char_length(nome) between 2 and 160 and nome=btrim(regexp_replace(nome,'[[:space:]]+',' ','g'))),
 comune text not null default '' check (char_length(comune)<=120 and comune=btrim(regexp_replace(comune,'[[:space:]]+',' ','g'))),
 nome_normalizzato text generated always as (public.normalizza_ente_appartenenza(nome)) stored,
 comune_normalizzato text generated always as (public.normalizza_ente_appartenenza(comune)) stored,
 creato_da uuid not null default auth.uid() references auth.users(id) on delete restrict,
 creato_il timestamptz not null default clock_timestamp()
);
create unique index enti_appartenenza_unici on public.enti_appartenenza(nome_normalizzato,comune_normalizzato);
create index enti_appartenenza_nome on public.enti_appartenenza(nome_normalizzato);
alter table public.enti_appartenenza enable row level security;
revoke all on public.enti_appartenenza from public,anon;
grant select,insert on public.enti_appartenenza to authenticated;

-- Il gate dei nuovi account non viene aggirato: serve una sessione confermata;
-- sono ammessi il completamento della registrazione oppure un account abilitato.
create function public.ente_appartenenza_autorizzato() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from auth.users u
  where u.id=auth.uid() and u.email_confirmed_at is not null and u.deleted_at is null
   and (u.banned_until is null or u.banned_until<=now())
 )
 and not exists(select 1 from public.eliminazioni_account_pendenti e where e.utente_id=auth.uid())
 and (public.registrazione_da_completare() or public.account_corrente_abilitato())
$$;
revoke all on function public.ente_appartenenza_autorizzato() from public,anon;
grant execute on function public.ente_appartenenza_autorizzato() to authenticated;

create policy enti_appartenenza_lettura on public.enti_appartenenza for select to authenticated
 using (public.ente_appartenenza_autorizzato());
create policy enti_appartenenza_creazione on public.enti_appartenenza for insert to authenticated
 with check (public.ente_appartenenza_autorizzato() and creato_da=auth.uid());

alter table public.richieste add column ente_appartenenza_id uuid
 references public.enti_appartenenza(id) on delete restrict;
create index richieste_ente_appartenenza_idx on public.richieste(ente_appartenenza_id);

-- Overload retrocompatibile: chiama la stessa catena v20/v19 e collega l'ente
-- alla sola domanda dell'utente autenticato nella medesima transazione.
create function public.salva_domanda_v20(
 p_nome text,p_cognome text,p_data_nascita date,p_luogo_nascita text,p_codice_fiscale text,p_indirizzo text,p_cap text,p_comune text,p_telefono text,
 p_nome_tutore text,p_cognome_tutore text,p_parentela_tutore text,p_flag_statuto boolean,p_flag_privacy boolean,p_flag_immagini boolean,
 p_versione_statuto text,p_versione_privacy text,p_invia boolean,p_provincia_nascita text,p_stato_nascita text,p_sesso_cf text,
 p_versione_immagini text,p_emergenza_nome text,p_emergenza_telefono text,p_scelta_attesa bigint,p_ente_appartenenza_id uuid
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_prior public.richieste%rowtype; v_test boolean; v_pending boolean; v_choice bigint; v_result uuid;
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
 if found and (v_prior.versione_statuto is not null or v_prior.versione_privacy is not null)
 and (coalesce(v_prior.versione_statuto like 'TEST-COLLAUDO-%',false) or coalesce(v_prior.versione_privacy like 'TEST-COLLAUDO-%',false)) is distinct from v_test then
  raise exception 'Non convertire pratica reale e collaudo' using errcode='P3509';
 end if;
 if p_ente_appartenenza_id is not null and not exists(select 1 from public.enti_appartenenza e where e.id=p_ente_appartenenza_id) then
  raise exception 'Ente di appartenenza non valido' using errcode='23503';
 end if;
 if v_pending then
  select id into v_choice from public.scelte_iscrizione where utente_id=auth.uid() and tipo='immagini' order by id desc limit 1;
 else v_choice:=p_scelta_attesa; end if;
 perform public.registra_scelta_verificata(p_flag_immagini,p_versione_immagini,v_choice,'domanda');
 v_result:=public.salva_domanda_v19(p_nome,p_cognome,p_data_nascita,p_luogo_nascita,p_codice_fiscale,p_indirizzo,p_cap,p_comune,p_telefono,p_nome_tutore,p_cognome_tutore,p_parentela_tutore,p_flag_statuto,p_flag_privacy,null,p_versione_statuto,p_versione_privacy,p_invia,p_provincia_nascita,p_stato_nascita,p_sesso_cf,p_versione_immagini,p_emergenza_nome,p_emergenza_telefono);
 update public.richieste set ente_appartenenza_id=p_ente_appartenenza_id where id=v_result and utente_id=auth.uid();
 if not found then raise exception 'Domanda non collegabile' using errcode='42501'; end if;
 if v_pending and not exists(select 1 from public.richieste where id=v_result and utente_id=auth.uid() and stato<>'bozza')
 then raise exception 'Domanda non trasmessa' using errcode='42501'; end if;
 return v_result;
end $$;
revoke all on function public.salva_domanda_v20(text,text,date,text,text,text,text,text,text,text,text,text,boolean,boolean,boolean,text,text,boolean,text,text,text,text,text,text,bigint,uuid) from public,anon;
grant execute on function public.salva_domanda_v20(text,text,date,text,text,text,text,text,text,text,text,text,boolean,boolean,boolean,text,text,boolean,text,text,text,text,text,text,bigint,uuid) to authenticated;
commit;
