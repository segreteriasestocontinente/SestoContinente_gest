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
