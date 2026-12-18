-- Scelta facoltativa del corso nella domanda: pre-iscrizione, non frequenza.
-- Migrazione additiva per il solo LAB. Conserva gli overload v20 a 25 e 26 argomenti.
begin;

alter table public.richieste add column corso_edizione_id uuid
 references public.edizioni_corsi(id) on delete restrict;
create index richieste_corso_edizione_idx on public.richieste(corso_edizione_id);

-- Catalogo minimo per la domanda. Non apre l'area operativa agli account pending.
create function public.corsi_per_domanda()
returns table(edizione_id uuid,nome text,inizio date,fine date,tipo text,livello smallint,aperto boolean)
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.ente_appartenenza_autorizzato() then
  raise exception 'Accesso negato' using errcode='42501';
 end if;
 return query
 select e.id,e.nome,e.inizio,e.fine,c.tipo,c.livello,e.stato in ('programmato','attivo')
 from public.edizioni_corsi e join public.corsi c on c.id=e.corso_id
 where e.stato in ('programmato','attivo')
 or exists(select 1 from public.richieste r where r.utente_id=auth.uid()
  and r.corso_edizione_id=e.id and r.stato in ('bozza','integrazione_richiesta'))
 order by e.inizio,e.nome,e.id;
end $$;
revoke all on function public.corsi_per_domanda() from public,anon;
grant execute on function public.corsi_per_domanda() to authenticated;

-- Nuovo overload: il corso viene salvato nella stessa transazione della domanda.
-- Una scelta storica rimane leggibile se l'edizione chiude; una nuova scelta deve essere aperta.
create function public.salva_domanda_v20(
 p_nome text,p_cognome text,p_data_nascita date,p_luogo_nascita text,p_codice_fiscale text,p_indirizzo text,p_cap text,p_comune text,p_telefono text,
 p_nome_tutore text,p_cognome_tutore text,p_parentela_tutore text,p_flag_statuto boolean,p_flag_privacy boolean,p_flag_immagini boolean,
 p_versione_statuto text,p_versione_privacy text,p_invia boolean,p_provincia_nascita text,p_stato_nascita text,p_sesso_cf text,
 p_versione_immagini text,p_emergenza_nome text,p_emergenza_telefono text,p_scelta_attesa bigint,p_ente_appartenenza_id uuid,p_corso_edizione_id uuid
) returns uuid language plpgsql security definer set search_path='' as $$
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
 if p_ente_appartenenza_id is not null and not exists(select 1 from public.enti_appartenenza e where e.id=p_ente_appartenenza_id) then
  raise exception 'Ente di appartenenza non valido' using errcode='23503';
 end if;
 if p_corso_edizione_id is not null
 and (not v_had_prior or v_prior.corso_edizione_id is distinct from p_corso_edizione_id)
 and not exists(select 1 from public.edizioni_corsi e where e.id=p_corso_edizione_id and e.stato in ('programmato','attivo')) then
  raise exception 'Edizione del corso non selezionabile' using errcode='P3427';
 end if;
 if v_pending then
  select id into v_choice from public.scelte_iscrizione where utente_id=auth.uid() and tipo='immagini' order by id desc limit 1;
 else v_choice:=p_scelta_attesa; end if;
 perform public.registra_scelta_verificata(p_flag_immagini,p_versione_immagini,v_choice,'domanda');
 v_result:=public.salva_domanda_v19(p_nome,p_cognome,p_data_nascita,p_luogo_nascita,p_codice_fiscale,p_indirizzo,p_cap,p_comune,p_telefono,p_nome_tutore,p_cognome_tutore,p_parentela_tutore,p_flag_statuto,p_flag_privacy,null,p_versione_statuto,p_versione_privacy,p_invia,p_provincia_nascita,p_stato_nascita,p_sesso_cf,p_versione_immagini,p_emergenza_nome,p_emergenza_telefono);
 update public.richieste set ente_appartenenza_id=p_ente_appartenenza_id,corso_edizione_id=p_corso_edizione_id
 where id=v_result and utente_id=auth.uid();
 if not found then raise exception 'Domanda non collegabile' using errcode='42501'; end if;
 if v_pending and not exists(select 1 from public.richieste where id=v_result and utente_id=auth.uid() and stato<>'bozza')
 then raise exception 'Domanda non trasmessa' using errcode='42501'; end if;
 return v_result;
end $$;
revoke all on function public.salva_domanda_v20(text,text,date,text,text,text,text,text,text,text,text,text,boolean,boolean,boolean,text,text,boolean,text,text,text,text,text,text,bigint,uuid,uuid) from public,anon;
grant execute on function public.salva_domanda_v20(text,text,date,text,text,text,text,text,text,text,text,text,boolean,boolean,boolean,text,text,boolean,text,text,text,text,text,text,bigint,uuid,uuid) to authenticated;

-- L'unica eccezione allo stato iniziale staff e' la conversione autorizzata della
-- pre-iscrizione approvata. Il marcatore transazionale identifica domanda e posizione.
create or replace function public.valida_nuova_iscrizione_guidata()
returns trigger language plpgsql set search_path='' as $$
declare v_stagione uuid; v_stato text;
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
 if tg_op='INSERT' and (new.stato not in ('in_attesa','iscritto') or (new.stato='in_attesa' and public.is_staff() and not public.owns_person(new.persona_id) and new.riserva_autorizzata_il is null
 and not exists(select 1 from public.richieste r where r.id::text=current_setting('sesto.preiscrizione_corso_richiesta',true)
  and r.stato='approvata' and r.persona_id=new.persona_id and r.corso_edizione_id=new.edizione_id))) then
  raise exception 'Stato iniziale non valido' using errcode='P3413';
 end if;
 if new.stato in ('in_attesa','iscritto') then
  select e.stagione_id,e.stato into v_stagione,v_stato from public.edizioni_corsi e where e.id=new.edizione_id;
  if not found or v_stato not in ('programmato','attivo') then raise exception 'Edizione non aperta' using errcode='P3413'; end if;
  if new.stato='iscritto' and not exists(select 1 from public.gest_soci_iscrivibili s where s.persona_id=new.persona_id and s.stagione_id=v_stagione) then
   raise exception 'Adesione attiva e tessera valida nella stagione obbligatorie' using errcode='P3413';
  end if;
  if new.stato='in_attesa' and not exists(select 1 from public.adesioni a where a.persona_id=new.persona_id and a.stagione_id=v_stagione and a.stato in ('attiva','da_perfezionare'))
   and not (new.riserva_autorizzata_il is not null and public.is_staff() and not exists(select 1 from public.adesioni a where a.persona_id=new.persona_id and a.stagione_id=v_stagione)) then
   raise exception 'Adesione associativa della stagione non presente' using errcode='P3413';
  end if;
 end if;
 return new;
end $$;

-- Dopo l'approvazione lo staff registra esplicitamente la richiesta del corsista.
-- Non crea adesioni o tessere, non conferma l'iscrizione e non abilita presenze.
create function public.registra_preiscrizione_corso(p_richiesta uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_r public.richieste%rowtype; v_id uuid;
begin
 if not public.is_staff() then raise exception 'Accesso negato' using errcode='42501'; end if;
 select * into v_r from public.richieste where id=p_richiesta for update;
 if not found or v_r.stato<>'approvata' or v_r.persona_id is null or v_r.corso_edizione_id is null then
  raise exception 'Pre-iscrizione non registrabile' using errcode='P3427';
 end if;
 select i.id into v_id from public.iscrizioni_corsi i
 where i.persona_id=v_r.persona_id and i.edizione_id=v_r.corso_edizione_id;
 if found then return v_id; end if;
 if not exists(select 1 from public.edizioni_corsi e join public.adesioni a on a.stagione_id=e.stagione_id
  where e.id=v_r.corso_edizione_id and e.stato in ('programmato','attivo') and e.direttore_id is distinct from v_r.persona_id
  and a.persona_id=v_r.persona_id and a.stato in ('attiva','da_perfezionare'))
 or exists(select 1 from public.assegnazioni_istruttori a where a.edizione_id=v_r.corso_edizione_id and a.persona_id=v_r.persona_id) then
  raise exception 'Requisiti per la richiesta non presenti' using errcode='P3413';
 end if;
 perform set_config('sesto.preiscrizione_corso_richiesta',p_richiesta::text,true);
 begin
  insert into public.iscrizioni_corsi(edizione_id,persona_id,stato)
  values(v_r.corso_edizione_id,v_r.persona_id,'in_attesa') returning id into v_id;
 exception when unique_violation then
  select i.id into v_id from public.iscrizioni_corsi i
  where i.persona_id=v_r.persona_id and i.edizione_id=v_r.corso_edizione_id;
  if not found then raise; end if;
  return v_id;
 end;
 insert into public.eventi_pratica(richiesta_id,attore_id,evento)
 values(p_richiesta,auth.uid(),'preiscrizione_corso_registrata');
 return v_id;
end $$;
revoke all on function public.registra_preiscrizione_corso(uuid) from public,anon;
grant execute on function public.registra_preiscrizione_corso(uuid) to authenticated;

-- Anche una richiesta ordinaria in attesa deve mostrare i requisiti mancanti.
-- Gli istruttori ricevono soltanto gli stessi codici amministrativi, mai file o note sanitarie.
create or replace function sesto_riserva_privata.esito(p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
DECLARE i public.iscrizioni_corsi%ROWTYPE; b text[]; stato text; dettagli boolean; nome text; cognome text;
BEGIN
 SELECT * INTO i FROM public.iscrizioni_corsi WHERE id=p_id;
 IF NOT FOUND OR (i.riserva_autorizzata_il IS NULL AND i.stato NOT IN ('iscritto','in_attesa')) THEN RETURN NULL; END IF;
 IF coalesce(auth.role(),'')<>'service_role' AND (auth.uid() IS NULL OR NOT coalesce(public.account_corrente_abilitato(),false) OR
 NOT (coalesce(public.is_staff(),false) OR coalesce(public.owns_person(i.persona_id),false) OR coalesce(public.insegna_edizione(i.edizione_id),false))) THEN RETURN NULL; END IF;
 dettagli:=coalesce(auth.role(),'')='service_role' OR coalesce(public.is_staff(),false) OR coalesce(public.owns_person(i.persona_id),false) OR coalesce(public.insegna_edizione(i.edizione_id),false);
 SELECT p.nome,p.cognome INTO nome,cognome FROM public.persone p WHERE p.id=i.persona_id;
 IF i.stato IN ('ritirato','respinto','concluso') THEN RETURN jsonb_build_object('stato','storica','nome',nome,'cognome',cognome); END IF;
 b:=sesto_riserva_privata.blocchi(i.id,NULL,false);
 stato:=CASE WHEN i.stato='iscritto' AND (i.riserva_abilitata_il IS NOT NULL OR i.riserva_autorizzata_il IS NULL) THEN CASE WHEN cardinality(b)=0 THEN 'idonea' WHEN i.riserva_autorizzata_il IS NULL AND NOT EXISTS(SELECT 1 FROM public.verifiche_riserva_corso v WHERE v.iscrizione_id=i.id) THEN 'da_verificare' ELSE 'sospesa' END WHEN cardinality(b)=0 THEN 'pronta' ELSE 'con_riserva' END;
 RETURN jsonb_build_object('stato',stato,'modalita',CASE WHEN i.modalita_ordinaria_verificata OR i.riserva_autorizzata_il IS NULL THEN 'ordinaria' ELSE 'riserva' END,'nome',nome,'cognome',cognome,'blocchi',CASE WHEN dettagli THEN to_jsonb(b) ELSE '[]'::jsonb END);
END $$;

create or replace view public.gest_idoneita_riserva as
select id,edizione_id,persona_id,stato,riserva_abilitata_il,
 sesto_riserva_privata.esito(id) as esito
from public.iscrizioni_corsi i
where riserva_autorizzata_il is not null or stato in ('iscritto','in_attesa');

-- Vista minima: staff oppure solo istruttori assegnati all'edizione. Nessun dato sanitario.
create view public.preiscrizioni_corsi_visibili with (security_barrier=true) as
select r.id as richiesta_id,r.corso_edizione_id as edizione_id,r.persona_id,
 r.nome,r.cognome,r.stato as stato_domanda,r.inviata_il,
 i.id as iscrizione_id,i.stato as stato_iscrizione
from public.richieste r
left join public.iscrizioni_corsi i on i.persona_id=r.persona_id and i.edizione_id=r.corso_edizione_id
where r.corso_edizione_id is not null
 and r.stato in ('inviata','in_verifica','integrazione_richiesta','approvata')
 and (public.is_staff() or public.insegna_edizione(r.corso_edizione_id));
revoke all on public.preiscrizioni_corsi_visibili from public,anon;
grant select on public.preiscrizioni_corsi_visibili to authenticated;

commit;
