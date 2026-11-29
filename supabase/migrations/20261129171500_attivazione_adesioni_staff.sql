-- Permette allo staff abilitato di registrare lo stato attivo senza creare un verbale fittizio.
-- Non modifica alcun dato esistente, le RLS, il trigger di audit o i requisiti dei corsi.
create or replace function public.adesione_attiva_solo_con_delibera()
returns trigger language plpgsql set search_path to '' as $$
begin
 if new.stato='attiva' and (old.stato<>'attiva' or new.verbale_cda_id is distinct from old.verbale_cda_id) then
  if new.verbale_cda_id is null then
   if not public.is_staff() then raise exception 'Attivazione amministrativa riservata allo staff' using errcode='42501'; end if;
  elsif not exists(select 1 from public.cda_verbali v where v.id=new.verbale_cda_id and v.stato='approvato' and v.tipo in ('Approvazione Adesioni Soci','Misto')) then
   raise exception 'Delibera non valida per ammissione soci';
  end if;
 end if;
 return new;
end $$;
