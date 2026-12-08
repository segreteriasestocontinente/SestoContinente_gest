-- New Auth identities are confined to completing their application. Existing accounts
-- keep their historical status. No existing request or membership is rewritten.
begin;
create table public.registrazioni_unificate (
 utente_id uuid primary key references auth.users(id) on delete cascade,
 creata_il timestamptz not null default clock_timestamp()
);
alter table public.registrazioni_unificate enable row level security;
revoke all on public.registrazioni_unificate from public, anon, authenticated;

create function public.registrazione_unificata_nuovo_account() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.registrazioni_unificate(utente_id) values(new.id);
 return new;
end $$;
revoke all on function public.registrazione_unificata_nuovo_account() from public,anon,authenticated;
create trigger registrazione_unificata_nuovo_account after insert on auth.users
for each row execute function public.registrazione_unificata_nuovo_account();

create function public.registrazione_da_completare() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.registrazioni_unificate g where g.utente_id=auth.uid())
 and not exists(select 1 from public.richieste r where r.utente_id=auth.uid() and r.stato<>'bozza')
 and not exists(select 1 from public.ruoli_utente x where x.utente_id=auth.uid() and x.ruolo in ('amministratore','segreteria','istruttore','consigliere_cda'))
 and not exists(select 1 from public.collegamenti_persone c where c.utente_id=auth.uid());
$$;
revoke all on function public.registrazione_da_completare() from public,anon;
grant execute on function public.registrazione_da_completare() to authenticated;

create or replace function public.account_corrente_abilitato() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.users u where u.id=auth.uid() and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()))
 and not exists(select 1 from public.eliminazioni_account_pendenti e where e.utente_id=auth.uid())
 and (not public.registrazione_da_completare() or coalesce(current_setting('sesto.registrazione_finalizzazione',true)=auth.uid()::text,false));
$$;

-- The original v20 -> v19 -> v12 transaction remains authoritative for validation,
-- deduplication, historical consents and submission. Only this definer can briefly
-- enable the existing guarded SQL functions during a new account's final submission.
create or replace function public.salva_domanda_v20(
 p_nome text,p_cognome text,p_data_nascita date,p_luogo_nascita text,p_codice_fiscale text,p_indirizzo text,p_cap text,p_comune text,p_telefono text,
 p_nome_tutore text,p_cognome_tutore text,p_parentela_tutore text,p_flag_statuto boolean,p_flag_privacy boolean,p_flag_immagini boolean,
 p_versione_statuto text,p_versione_privacy text,p_invia boolean,p_provincia_nascita text,p_stato_nascita text,p_sesso_cf text,
 p_versione_immagini text,p_emergenza_nome text,p_emergenza_telefono text,p_scelta_attesa bigint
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
 -- Signup records the first image choice before an incomplete user can read
 -- the restricted table. No other user action can modify it while gated.
 if v_pending then
  select id into v_choice from public.scelte_iscrizione where utente_id=auth.uid() and tipo='immagini' order by id desc limit 1;
 else v_choice:=p_scelta_attesa; end if;
 perform public.registra_scelta_verificata(p_flag_immagini,p_versione_immagini,v_choice,'domanda');
 v_result:=public.salva_domanda_v19(p_nome,p_cognome,p_data_nascita,p_luogo_nascita,p_codice_fiscale,p_indirizzo,p_cap,p_comune,p_telefono,p_nome_tutore,p_cognome_tutore,p_parentela_tutore,p_flag_statuto,p_flag_privacy,null,p_versione_statuto,p_versione_privacy,p_invia,p_provincia_nascita,p_stato_nascita,p_sesso_cf,p_versione_immagini,p_emergenza_nome,p_emergenza_telefono);
 if v_pending and not exists(select 1 from public.richieste where id=v_result and utente_id=auth.uid() and stato<>'bozza')
 then raise exception 'Domanda non trasmessa' using errcode='42501'; end if;
 return v_result;
end $$;
revoke all on function public.salva_domanda_v20(text,text,date,text,text,text,text,text,text,text,text,text,boolean,boolean,boolean,text,text,boolean,text,text,text,text,text,text,bigint) from public,anon;
grant execute on function public.salva_domanda_v20(text,text,date,text,text,text,text,text,text,text,text,text,boolean,boolean,boolean,text,text,boolean,text,text,text,text,text,text,bigint) to authenticated;
commit;
