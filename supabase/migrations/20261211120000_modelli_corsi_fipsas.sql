begin;

create table public.modelli_corsi(
 id uuid primary key default gen_random_uuid(),
 codice text not null unique check(codice ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
 titolo text not null check(length(btrim(titolo)) between 2 and 150),
 ente text not null default 'FIPSAS' check(ente='FIPSAS'),
 tipo text not null check(tipo in ('ARA','APNEA','NUOTO_LIBERO')),
 livello smallint check(livello between 1 and 5),
 creato_da uuid not null references auth.users(id),
 creato_il timestamptz not null default now(),
 constraint livello_modello_ara check(tipo<>'ARA' or livello is not null)
);

create table public.versioni_modelli_corsi(
 id uuid primary key default gen_random_uuid(),
 modello_id uuid not null references public.modelli_corsi(id) on delete restrict,
 versione integer not null check(versione>0),
 documento_id uuid not null unique references public.documenti(id) on delete restrict,
 fonte_nome text not null check(length(btrim(fonte_nome)) between 2 and 120),
 fonte_url text not null check(length(fonte_url)<=500 and fonte_url ~ '^https://'),
 sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
 caricato_da uuid not null references auth.users(id),
 caricato_il timestamptz not null default now(),
 unique(modello_id,versione),
 unique(modello_id,sha256)
);

alter table public.modelli_corsi enable row level security;
alter table public.versioni_modelli_corsi enable row level security;
create policy modelli_corsi_read_staff on public.modelli_corsi
 for select to authenticated using((select public.is_staff()));
create policy versioni_modelli_corsi_read_staff on public.versioni_modelli_corsi
 for select to authenticated using((select public.is_staff()));
revoke insert,update,delete,truncate on public.modelli_corsi from anon,authenticated;
revoke insert,update,delete,truncate on public.versioni_modelli_corsi from anon,authenticated;
grant select on public.modelli_corsi to authenticated;
grant select on public.versioni_modelli_corsi to authenticated;

create function public.riserva_versione_modello_corso_p0(
 p_attore uuid,
 p_modello_id uuid,
 p_codice text,
 p_titolo text,
 p_tipo text,
 p_livello smallint,
 p_versione_attesa integer,
 p_fonte_nome text,
 p_fonte_url text,
 p_sha256 text,
 p_documento jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare
 m public.modelli_corsi%ROWTYPE;
 v_latest integer;
 v_next integer;
 v_documento uuid;
 v_versione uuid;
 v_dati jsonb;
begin
 if p_attore is null or not exists(
  select 1 from public.ruoli_utente
  where utente_id=p_attore and ruolo in ('amministratore','segreteria')
 ) then raise exception 'Non autorizzato' using errcode='42501'; end if;
 if p_versione_attesa is null or p_versione_attesa<0
  or nullif(btrim(p_fonte_nome),'') is null or length(p_fonte_nome)>120
  or p_fonte_url is null or length(p_fonte_url)>500 or p_fonte_url !~ '^https://'
  or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$'
 then raise exception 'Metadati del modello non validi' using errcode='22023'; end if;

 if p_modello_id is null then
  if p_versione_attesa<>0 or p_codice is null or p_codice !~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'
   or nullif(btrim(p_titolo),'') is null or length(p_titolo)>150
   or p_tipo not in ('ARA','APNEA','NUOTO_LIBERO')
   or (p_tipo='ARA' and p_livello is null)
   or (p_livello is not null and p_livello not between 1 and 5)
  then raise exception 'Modello non valido' using errcode='22023'; end if;
  insert into public.modelli_corsi(codice,titolo,tipo,livello,creato_da)
  values(p_codice,p_titolo,p_tipo,p_livello,p_attore) returning * into m;
 else
  select * into m from public.modelli_corsi where id=p_modello_id for update;
  if not found then raise exception 'Modello non disponibile' using errcode='P0001'; end if;
 end if;

 select coalesce(max(v.versione),0) into v_latest
 from public.versioni_modelli_corsi v where v.modello_id=m.id;
 if v_latest<>p_versione_attesa then
  raise exception 'Il modello è cambiato: ricarica prima di creare una versione' using errcode='P4001';
 end if;
 v_next:=v_latest+1;
 v_dati:=p_documento||jsonb_build_object(
  'nome',left(m.titolo||' · versione '||v_next,150),
  'categoria','Modello corso FIPSAS',
  'ambito','amministrativo',
  'visibilita','staff',
  'utente_id',null,
  'persona_id',null,
  'edizione_id',null,
  'programma_versione_id',null,
  'scadenza_conservazione',null
 );
 v_documento:=public.riserva_documento_verificato_p0(p_attore,v_dati);
 insert into public.versioni_modelli_corsi(
  modello_id,versione,documento_id,fonte_nome,fonte_url,sha256,caricato_da
 ) values(m.id,v_next,v_documento,p_fonte_nome,p_fonte_url,p_sha256,p_attore)
 returning id into v_versione;
 return v_versione;
end $$;
revoke all on function public.riserva_versione_modello_corso_p0(uuid,uuid,text,text,text,smallint,integer,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.riserva_versione_modello_corso_p0(uuid,uuid,text,text,text,smallint,integer,text,text,text,jsonb) to service_role;

create function public.annulla_versione_modello_corso_p0(p_attore uuid,p_versione uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare
 r record;
begin
 select vm.id,vm.modello_id,vm.documento_id,d.percorso_storage
 into r
 from public.versioni_modelli_corsi vm
 join public.documenti d on d.id=vm.documento_id
 where vm.id=p_versione and vm.caricato_da=p_attore
  and vm.caricato_il>now()-interval '10 minutes'
  and d.caricato_da=p_attore
 for update of vm,d;
 if not found then return false; end if;
 if exists(select 1 from storage.objects o where o.bucket_id='sesto-documenti' and o.name=r.percorso_storage) then
  return false;
 end if;
 delete from public.versioni_modelli_corsi where id=r.id;
 delete from public.documenti where id=r.documento_id;
 delete from public.modelli_corsi m where m.id=r.modello_id
  and not exists(select 1 from public.versioni_modelli_corsi x where x.modello_id=m.id);
 return true;
end $$;
revoke all on function public.annulla_versione_modello_corso_p0(uuid,uuid) from public,anon,authenticated;
grant execute on function public.annulla_versione_modello_corso_p0(uuid,uuid) to service_role;

commit;
