-- Solo database locale con dati sintetici. Eseguire come gestore del DB, con ON_ERROR_STOP.
begin;
do $$begin
 if inet_server_addr() is null or not (inet_server_addr() in ('127.0.0.1'::inet,'::1'::inet)) then raise exception 'Solo QA locale';end if;
end$$;
select set_config('request.jwt.claim.sub',(select id::text from auth.users where email='socio@sestocontinente.test'),true);
select set_config('qa.own',(select persona_id::text from public.collegamenti_persone where utente_id=auth.uid() and relazione='titolare'),true);
with q as (insert into public.persone(nome,cognome,data_nascita) values ('ALTRA','PROVA QA','1985-06-02') returning id)
 select set_config('qa.other',(select id::text from q),true);
set local role authenticated;
do $$
declare mine uuid:=current_setting('qa.own')::uuid; other_id uuid:=current_setting('qa.other')::uuid;
begin
 if mine is null or not exists(select 1 from public.persone where id=mine) then raise exception 'Manca il socio QA';end if;
 update public.persone set civico='42/A' where id=mine;
 if not found then raise exception 'Recapiti non modificabili';end if;
 begin
  update public.persone set cognome='NON CONSENTITO' where id=mine;
  if found then raise exception 'T34 modifica diretta identità consentita';end if;
 exception when insufficient_privilege then null;
 end;
 if exists(select 1 from public.persone where id=other_id) then raise exception 'T35 lettura altrui consentita';end if;
 update public.persone set civico='NON CONSENTITO' where id=other_id;
 if found then raise exception 'T35 modifica altrui consentita';end if;
end $$;
rollback;
