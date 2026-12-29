-- Solo database QA locale sintetico, eseguire con ON_ERROR_STOP.
begin;
do $$begin
 if inet_server_addr() is null or inet_server_addr() not in ('127.0.0.1'::inet,'::1'::inet)
 then raise exception 'Solo QA locale'; end if;
end$$;

create temporary table qa_res (
 stato text, persona_id uuid, indirizzo text, civico text, cap text, comune text,
 provincia_residenza text, stato_residenza text, stato_nascita text,
 provincia_nascita text, sesso_cf text, codice_catastale_nascita text
) on commit drop;
create trigger qa_approva after update of stato on qa_res
 for each row execute function public.trasferisci_nascita_domanda_v13();

do $$
declare a uuid; b uuid; c uuid; d uuid;
begin
 insert into public.persone(nome,cognome,indirizzo,comune,civico,cap,provincia_residenza,stato_residenza)
 values ('QA','RESIDENZA A','VIA ARCHIVIO','BOLOGNA','11/A','40121','BO','ITALIA') returning id into a;
 insert into public.persone(nome,cognome) values ('QA','RESIDENZA B') returning id into b;
 insert into public.persone(nome,cognome,comune) values ('QA','RESIDENZA C','Firenze') returning id into c;
 insert into public.persone(nome,cognome,comune) values ('QA','RESIDENZA D','BOLOGNA') returning id into d;

 insert into qa_res(stato,persona_id,indirizzo,civico,cap,comune,provincia_residenza,stato_residenza)
 select 'inviata',id,'VIA NUOVA','9/B','50123','FIRENZE','FI','ITALIA' from unnest(array[a,c,d]) as v(id);
 insert into qa_res(stato,persona_id,indirizzo,civico,cap,comune,provincia_residenza,stato_residenza)
 values ('inviata',b,'QA STREET','2',null,'DUBLINO',null,'IRLANDA');
 update qa_res set stato='approvata';

 if not exists(select 1 from public.persone where id=a and comune='BOLOGNA' and provincia_residenza='BO'
    and indirizzo='VIA ARCHIVIO' and cap='40121' and civico='11/A' and stato_residenza='ITALIA')
 then raise exception 'Indirizzi diversi mescolati'; end if;
 if not exists(select 1 from public.persone where id=b and comune='DUBLINO' and provincia_residenza is null
    and indirizzo='QA STREET' and civico='2' and stato_residenza='IRLANDA' and cap is null)
 then raise exception 'Mancato trasferimento residenza estera'; end if;
 if not exists(select 1 from public.persone where id=c and upper(comune)='FIRENZE' and provincia_residenza='FI'
    and indirizzo='VIA NUOVA' and cap='50123' and civico='9/B' and stato_residenza='ITALIA')
 then raise exception 'Residenza compatibile non completata'; end if;
 if not exists(select 1 from public.persone where id=d and comune='BOLOGNA' and provincia_residenza is null
    and indirizzo is null and cap is null and civico is null)
 then raise exception 'Residenza parziale in conflitto sovrascritta'; end if;
end$$;
rollback;
