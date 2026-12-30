-- No FK or triggers into the operational Council, membership or numbering tables.
create table public.cda_simulazioni (
 id uuid primary key,
 autore uuid not null,
 revisione integer not null default 1 check(revisione>0),
 creata_il timestamptz not null default now(),
 archiviata boolean not null default false,
 prova jsonb not null check(jsonb_typeof(prova)='object' and octet_length(prova::text)<200000),
 pdf text,
 word text,
 check ((pdf is null)=(word is null)),
 check (pdf is null or (length(pdf) between 10 and 1500000 and length(word) between 10 and 1500000))
);
alter table public.cda_simulazioni enable row level security;
revoke all on table public.cda_simulazioni from public,anon,authenticated,service_role;
grant select on table public.cda_simulazioni to authenticated;
grant select,insert,update on table public.cda_simulazioni to service_role;
create policy solo_proprie_simulazioni on public.cda_simulazioni for select to authenticated
 using (autore=(select auth.uid()) and (select public.is_admin()));
create unique index cda_simulazione_corrente on public.cda_simulazioni(autore) where not archiviata;
create index cda_simulazioni_autore on public.cda_simulazioni(autore,creata_il desc);
notify pgrst,'reload schema';
