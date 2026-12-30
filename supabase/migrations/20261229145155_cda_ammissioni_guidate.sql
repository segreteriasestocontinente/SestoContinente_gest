-- Only extend the existing staff gateway. No backfill or new API grants.
begin;
set local lock_timeout='4s';
create function cda14_private.cerca_nome(etichetta text, ricerca text)
returns boolean language sql immutable security invoker set search_path='' as $$
 with norm as (
  select regexp_replace(translate(lower(normalize(coalesce(etichetta,''),NFD)), '’‘ʼ''','    '),U&'[\0300-\036f]','','g') nome,
         regexp_replace(translate(lower(normalize(coalesce(ricerca,''),NFD)), '’‘ʼ''','    '),U&'[\0300-\036f]','','g') q
 )
 select not exists(select from norm,regexp_split_to_table(q,'[[:space:]]+') t
  where strpos(nome,t)=0 and strpos(regexp_replace(nome,'[[:space:]]','','g'),t)=0)
$$;
revoke all on function cda14_private.cerca_nome(text,text) from public,anon,authenticated,service_role;

-- Read all the rows in a single consistent snapshot. Never infer the request
-- from the most recent application for the person.
create function cda14_private.quadro_ammissioni()
returns jsonb language sql stable security invoker set search_path='' as $$
with disponibili as materialized (select * from cda14_private.coda_ammissioni(null)),
posizioni as (
 select a.id,a.persona_id,a.stagione_id,p.nome,p.cognome,s.nome stagione,s.dal,s.al,
 r.id richiesta_id,(r.inviata_il at time zone 'Europe/Rome')::date presentata_il,
 (r.esaminata_il at time zone 'Europe/Rome')::date verificata_il,
 coalesce(pr.categoria,'da_classificare') categoria,c.impronta,ag.seduta_id,
 e.esito,e.data_delibera,e.ultima_seduta,
 case when ag.id is not null then case when exists(
   select 1 from cda14_private.coda_ammissioni(ag.seduta_id) z where z.id=a.id and z.impronta=ag.impronta
 ) then 'in_seduta' else 'modificata' end
 when c.id is not null then 'disponibile'
 when e.esito='respinta' then 'respinta'
 when e.esito='rinviata' and pr.categoria is distinct from 'nuova_manualizzata' then 'rinviata'
 when pr.categoria='nuova_manualizzata' then 'manuale'
 when a.verbale_cda_id is not null or exists(select from public.cda_adesioni l where l.adesione_id=a.id) then 'storico'
 when exists(select from public.qualifiche_associative q where q.persona_id=a.persona_id and q.cessata_il is null
   and (q.ammessa_il is null or q.ammessa_il<=(now() at time zone 'Europe/Rome')::date) and q.origine<>'appello'
   and (pr.adesione_id is null or pr.qualifica_id=q.id)) then 'annuale'
 when a.stato='sospesa' and pr.adesione_id is null and not exists(select from public.qualifiche_associative q where q.persona_id=a.persona_id) then 'annuale'
 else 'verificare' end stato
 from public.adesioni a join public.persone p on p.id=a.persona_id join public.stagioni s on s.id=a.stagione_id
 left join disponibili c on c.id=a.id
 left join public.provenienza_adesioni pr on pr.adesione_id=a.id
 left join cda14_private.agenda_ammissioni ag on ag.adesione_id=a.id and ag.rilasciata_il is null
 left join public.richieste r on r.id=coalesce(ag.richiesta_id,c.richiesta_id,pr.richiesta_id) and r.persona_id=a.persona_id
 left join lateral (select x.esito,d.data_delibera,x.seduta_id ultima_seduta from public.cda_esiti_domande x
 join public.cda_deliberazioni d on d.id=x.delibera_id where x.adesione_id=a.id and x.persona_id=a.persona_id
 order by d.data_delibera desc,d.registrata_il desc,x.id desc limit 1) e on true
 where a.stato in ('da_perfezionare','sospesa') or ag.id is not null
), sedute as (
 select s.id,s.data_seduta,s.periodo_dal,s.periodo_al,s.stato,s.numero_progressivo,
 exists(select from cda14_private.conferme_beta f where f.versione_id=v.id) confermata
 from public.cda_sedute s left join lateral (select id from cda14_private.documenti_versioni
 where seduta_id=s.id order by versione desc limit 1) v on true
)
select jsonb_build_object('posizioni',coalesce((select jsonb_agg(posizioni order by cognome,nome,id) from posizioni),'[]'),
 'sedute',coalesce((select jsonb_agg(sedute order by data_seduta desc,id) from sedute),'[]'),
 'oggi',(now() at time zone 'Europe/Rome')::date,
 'configurato',(select count(*)>=2 from public.cda_mandati where (now() at time zone 'Europe/Rome')::date between dal and al and (cessato_il is null or cessato_il>(now() at time zone 'Europe/Rome')::date))
 and (select count(distinct carica)=2 from public.cda_cariche where carica in ('presidente','segretario') and (now() at time zone 'Europe/Rome')::date between dal and coalesce(al,'infinity')))
where auth.uid() is not null and public.is_staff()
$$;
revoke all on function cda14_private.quadro_ammissioni() from public,anon,authenticated,service_role;

-- Fail closed on any drift from the inspected definitions. Preserve the
-- previous gateway ACL, locks, attribution, idempotency and statutory checks.
do $patch$
declare f record; src text; x text;
begin
 for f in select * from (values
 ('cda14_private.beta_documenti_authenticated(text,jsonb)','8345c8a0c32758f53f3eba69813106db'),
 ('cda14_private.beta_operativa(text,jsonb)','226006ebabe28ce301abb939a6c9bb28'),
 ('cda14_private.riserva_ammissioni(uuid,jsonb)','cd72c092dc09f2bf59234a73784d100d'),
 ('cda14_private.coda_ammissioni(uuid)','ac7c0a2e594efb1ab34200b6f8e52f67'),
 ('public.stati_ratifica_domande(uuid[])','a1e6c58edaf351f1ca451b6924ba679d')
 ) t(fn,h) loop
 select pg_get_functiondef(oid) into strict src from pg_proc where oid=f.fn::regprocedure and md5(prosrc)=f.h;
 if f.fn like '%beta_documenti_authenticated%' then
  src:=replace(src,'cda-v14-err003-renderer-3','cda-v14-guided-renderer-4');
 elsif f.fn like '%beta_operativa%' then
  src:=replace(src,$a$WHEN 'coda_ammissioni' THEN$a$,$a$WHEN 'coda_ammissioni' THEN
  IF p_args->>'vista'='sedute' THEN
   RETURN jsonb_build_object('ids',coalesce((select jsonb_agg(distinct t.seduta_id)
    from (
     select e.seduta_id,e.nominativo_snapshot nome from public.cda_esiti_domande e
     union all select ag.seduta_id,concat_ws(' ',p.nome,p.cognome) from cda14_private.agenda_ammissioni ag
      join public.persone p on p.id=ag.persona_id where ag.rilasciata_il is null
    ) t where length(p_args->>'q') between 1 and 100 and cda14_private.cerca_nome(t.nome,p_args->>'q')),'[]'));
  END IF;
  IF p_args->>'vista'='quadro' THEN RETURN cda14_private.quadro_ammissioni(); END IF;$a$);
  foreach x in array array['q.','','p.'] loop
   src:=replace(src,format($a$concat_ws(' ',%scognome,%snome) ILIKE '%%'||coalesce(p_args->>'q','')||'%%'$a$,x,x),
     format($a$cda14_private.cerca_nome(concat_ws(' ',%scognome,%snome),p_args->>'q')$a$,x,x));
  end loop;
  if src like '% ILIKE %' then raise exception 'Filtro nominativo incompleto'; end if;
  src:=replace(src,$a$(SELECT r.id FROM public.richieste r WHERE r.persona_id=a.persona_id AND r.stato='approvata' ORDER BY r.inviata_il DESC NULLS LAST,r.id LIMIT 1)$a$,
    $a$(SELECT c.richiesta_id FROM cda14_private.coda_ammissioni(null) c WHERE c.id=a.id)$a$);
  src:=replace(src,'INSERT INTO public.cda_sedute(data_seduta',
   $a$IF nullif(p_args->>'periodo_al','')::date>v_data THEN RAISE EXCEPTION 'Periodo successivo alla seduta'; END IF;
   INSERT INTO public.cda_sedute(id,data_seduta$a$);
  src:=replace(src,'regole_id) VALUES(v_data,',$a$regole_id) VALUES(coalesce((p_args->>'bozza_id')::uuid,gen_random_uuid()),v_data,$a$);
  src:=replace(src,'SELECT e.id,e.adesione_id,e.esito,e.favorevoli','SELECT e.id,e.adesione_id,e.richiesta_id,e.delibera_id,e.esito,e.favorevoli');
  src:=replace(src,'q.ammessa_il,q.evidenza_ref,q.cessata_il', 'q.ammessa_il,q.evidenza_ref,(select e.seduta_id from public.cda_esiti_domande e where e.qualifica_id=q.id limit 1) seduta_id,q.cessata_il');
 elsif f.fn like '%riserva_ammissioni%' then
  src:=replace(src,'NOT BETWEEN 1 AND 25','NOT BETWEEN 1 AND 100');
  src:=replace(src,'IF row_q.riservata THEN',$a$
  IF NOT row_q.riservata AND sid.periodo_dal IS NOT NULL AND
    (row_q.presentata_il>sid.periodo_al OR (row_q.presentata_il<sid.periodo_dal AND item->>'arretrata' IS DISTINCT FROM 'true'))
    THEN RAISE EXCEPTION 'Verificare il periodo e confermare gli arretrati' USING ERRCODE='P3941'; END IF;
  IF row_q.riservata THEN$a$);
  src:=replace(src,'RETURN jsonb_build_object(''id'',p_seduta',$a$
  IF (SELECT count(*) FROM cda14_private.agenda_ammissioni WHERE seduta_id=p_seduta AND rilasciata_il IS NULL)>100 THEN
   RAISE EXCEPTION 'Massimo 100 domande in agenda' USING ERRCODE='P3942'; END IF;
  RETURN jsonb_build_object('id',p_seduta$a$);
 elsif f.fn like '%coda_ammissioni%' then
  src:=replace(src,'AND ss.data_seduta>=(r.inviata_il',$a$AND ss.data_seduta BETWEEN s.dal AND s.al
   AND ss.data_seduta>=(r.esaminata_il AT TIME ZONE 'Europe/Rome')::date
   AND NOT EXISTS(SELECT FROM public.cda_esiti_domande x JOIN public.cda_deliberazioni d ON d.id=x.delibera_id
     WHERE x.adesione_id=a.id AND x.esito='rinviata' AND d.data_delibera>ss.data_seduta)
   AND ss.data_seduta>=(r.inviata_il$a$);
 else
  src:=replace(src,$a$else 'in_attesa_ratifica'$a$,$a$
       when r.stato<>'approvata' then 'verifica_amministrativa'
       when exists(select from cda14_private.agenda_ammissioni ag where ag.richiesta_id=r.id and ag.persona_id=r.persona_id and ag.rilasciata_il is null) then 'in_seduta'
       when es.esito='rinviata' then 'rinviata'
       when es.esito is null and exists(select from public.qualifiche_associative qa where qa.persona_id=r.persona_id
         and qa.cessata_il is null and qa.origine<>'appello' and (qa.ammessa_il is null or qa.ammessa_il<=(now() at time zone 'Europe/Rome')::date)) then 'qualifica_corrente'
       else 'in_attesa_ratifica'$a$);
 end if;
 if src=pg_get_functiondef(f.fn::regprocedure) then raise exception 'Modifica non applicata %',f.fn; end if;
 execute src;
 end loop;
end $patch$;
notify pgrst,'reload schema';
commit;
