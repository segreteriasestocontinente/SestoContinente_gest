-- CANDIDATO: applicare solo in laboratorio, poi generare migrazione canonica con CLI.
-- direttore_id e' un riferimento di compatibilita', non un secondo incarico.
-- Nessun backfill o riscrittura automatica dei brevetti storici.
create or replace function public.sincronizza_istruttore_responsabile()
returns trigger language plpgsql security invoker set search_path='' as $$
declare a public.assegnazioni_istruttori%rowtype;
begin
 select * into a from public.assegnazioni_istruttori
 where edizione_id=new.id and ruolo='responsabile' for update;
 if new.direttore_id is null or a.persona_id is not distinct from new.direttore_id then return new; end if;
 if tg_op='UPDATE' and old.stato not in ('programmato','attivo') then
  raise exception 'Corso non operativo' using errcode='P3511';
 end if;
 if not exists(select 1 from public.qualifiche_istruttori where persona_id=new.direttore_id) then
  raise exception 'Qualifica non registrata' using errcode='P3512';
 end if;
 if exists(select 1 from public.assegnazioni_istruttori
   where edizione_id=new.id and persona_id=new.direttore_id and ruolo<>'responsabile') then
  raise exception 'Istruttore gia assegnato come aiuto' using errcode='P3512';
 end if;
 if a.id is null then
  insert into public.assegnazioni_istruttori(edizione_id,persona_id,ruolo)
  values(new.id,new.direttore_id,'responsabile');
 else
  update public.assegnazioni_istruttori set persona_id=new.direttore_id where id=a.id;
 end if;
 return new;
end $$;
revoke all on function public.sincronizza_istruttore_responsabile() from public,anon,authenticated;
drop trigger if exists sincronizza_istruttore_responsabile on public.edizioni_corsi;
create trigger sincronizza_istruttore_responsabile
after insert or update of direttore_id on public.edizioni_corsi
for each row execute function public.sincronizza_istruttore_responsabile();

-- Ripara soltanto lo specchio tecnico mancante di un incarico operativo gia' assegnato.
-- Non scegliere una persona diversa e non alterare corsi chiusi o dati incompatibili.
update public.edizioni_corsi e set direttore_id=a.persona_id
from public.assegnazioni_istruttori a
where a.edizione_id=e.id and a.ruolo='responsabile' and e.direttore_id is null
 and e.stato in ('programmato','attivo') and not exists(
  select 1 from public.iscrizioni_corsi i where i.edizione_id=e.id and i.persona_id=a.persona_id
   and i.stato in ('iscritto','in_attesa','concluso'));

-- I nuovi brevetti interni sono firmati esclusivamente dalla persona con l'incarico reale.
-- La gestione degli esterni e l'immutabilita' del firmatario storico restano identiche.
create or replace function public.firma_brevetto()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
 if tg_op='UPDATE' then
  if (new.id,new.edizione_id,new.persona_id,new.origine) is distinct from (old.id,old.edizione_id,old.persona_id,old.origine) then
   raise exception 'Intestatario, edizione e origine del brevetto non modificabili' using errcode='P3422';
  end if;
  if old.origine='esterno' then
   new.rilasciato_da_id:=null; new.rilasciato_da_nome:=null;
   if auth.uid() is not null and not public.is_staff() and (old.stato_verifica not in ('in_attesa','respinto') or new.stato_verifica<>'in_attesa') then
    raise exception 'La verifica è riservata alla segreteria' using errcode='42501';
   end if;
  else
   new.rilasciato_da_nome:=old.rilasciato_da_nome; new.rilasciato_da_id:=old.rilasciato_da_id;
   new.stato_verifica:=old.stato_verifica;
   new.centro_rilascio:=old.centro_rilascio; new.istruttore_esterno:=old.istruttore_esterno;
  end if;
  return new;
 end if;
 if new.origine='esterno' then
  if new.edizione_id is not null then raise exception 'Un brevetto esterno non è collegato a un corso interno' using errcode='P3422'; end if;
  if auth.uid() is not null and not public.is_staff() and new.stato_verifica<>'in_attesa' then raise exception 'La verifica è riservata alla segreteria' using errcode='42501'; end if;
  new.rilasciato_da_id:=null; new.rilasciato_da_nome:=null;
 else
  new.origine:='interno'; new.stato_verifica:='verificato';
  new.centro_rilascio:=null; new.istruttore_esterno:=null;
  select p.id,concat_ws(' ',p.nome,p.cognome) into new.rilasciato_da_id,new.rilasciato_da_nome
  from public.edizioni_corsi e
  join public.assegnazioni_istruttori a on a.edizione_id=e.id and a.ruolo='responsabile'
  join public.persone p on p.id=a.persona_id where e.id=new.edizione_id for share of e,a,p;
  if not found or not exists(select 1 from public.iscrizioni_corsi where edizione_id=new.edizione_id and persona_id=new.persona_id and stato in ('iscritto','concluso')) then
   raise exception 'Seleziona un corso frequentato dall’allievo con istruttore responsabile assegnato' using errcode='P3422';
  end if;
 end if;
 return new;
end $$;
