-- Allinea la precedenza degli stati FIPSAS al registro delle tessere.
begin;

CREATE OR REPLACE FUNCTION public.stati_allievi_iscrizione(p_edizione uuid)
 RETURNS TABLE(iscrizione_id uuid, persona_id uuid, nome text, cognome text, stato_associativo text, stato_fipsas text, numero text, emessa date, scade date, revisione bigint, puo_registrare boolean, scadenza_manuale boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select i.id,i.persona_id,p.nome,p.cognome,
 case when exists(select 1 from public.qualifiche_associative q where q.persona_id=p.id and q.cessata_il is null) then 'socio_attivo'
      when exists(select 1 from public.cda_esiti_domande x where x.persona_id=p.id and x.esito='respinta') then 'respinta'
      when exists(select 1 from public.richieste r
       left join iscrizione_flusso_private.anagrafiche_domande l on l.richiesta_id=r.id
       where (r.persona_id=p.id or l.persona_id=p.id) and r.stato in ('inviata','in_verifica','integrazione_richiesta','approvata')) then 'in_attesa_ratifica'
      else 'non_acquisito' end,
 case when t.id is null then 'assente'
      when t.stato='sospesa' then 'sospesa'
      when t.stato='scaduta' or t.scade_il<(now() at time zone 'Europe/Rome')::date then 'scaduta'
      when t.stato='attiva' and t.emessa_il<=(now() at time zone 'Europe/Rome')::date and nullif(btrim(t.numero_tessera),'') is not null then 'valida'
      else 'da_completare' end,
 case when public.is_staff() then t.numero_tessera end,
 case when public.is_staff() then t.emessa_il end,
 case when public.is_staff() then t.scade_il end,
 case when public.is_staff() then t.revisione end,
 public.is_staff() and f.attivo is true and a.stato in ('attiva','da_perfezionare'),
 f.regola_scadenza='manuale'
 from public.iscrizioni_corsi i join public.persone p on p.id=i.persona_id
 join public.edizioni_corsi e on e.id=i.edizione_id
 left join public.adesioni a on a.persona_id=p.id and a.stagione_id=e.stagione_id
 left join lateral (select * from public.enti_tesseramento_p321 f where
  lower(btrim(f.nome)) in ('fipsas','federazione italiana pesca sportiva e attività subacquee')
  order by f.attivo desc,(lower(btrim(f.nome))='fipsas') desc,f.id limit 1) f on true
 left join public.tesseramenti t on t.adesione_id=a.id and t.ente_id=f.id
 where i.edizione_id=p_edizione and public.account_corrente_abilitato()
 and (public.is_staff() or (public.is_instructor() and public.insegna_edizione(p_edizione)));
$function$;

commit;

