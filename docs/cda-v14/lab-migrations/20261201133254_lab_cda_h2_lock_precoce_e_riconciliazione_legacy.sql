BEGIN;
CREATE FUNCTION cda14_private.verifica_pendente_legacy(p_verbale uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
BEGIN
 IF EXISTS(
 SELECT 1 FROM public.cda_adesioni l JOIN public.adesioni a ON a.id=l.adesione_id
 LEFT JOIN public.provenienza_adesioni pr ON pr.adesione_id=a.id
 LEFT JOIN public.qualifiche_associative q ON q.id=pr.qualifica_id
 WHERE l.verbale_id=p_verbale AND (
 a.stato<>'da_perfezionare' OR (a.verbale_cda_id IS NOT NULL AND a.verbale_cda_id<>p_verbale)
 OR pr.categoria IS NULL OR pr.categoria NOT IN ('storica','rinnovo')
 OR q.id IS NULL OR q.persona_id<>a.persona_id OR q.cessata_il IS NOT NULL
 OR q.ammessa_il>(now() AT TIME ZONE 'Europe/Rome')::date
 OR q.origine='appello'
 OR (q.origine='delibera' AND NOT EXISTS(SELECT 1 FROM public.cda_esiti_domande e JOIN public.cda_deliberazioni d ON d.id=e.delibera_id WHERE e.qualifica_id=q.id AND e.persona_id=q.persona_id AND e.esito='ammessa' AND d.data_delibera=q.ammessa_il))
 )) THEN
 RAISE EXCEPTION 'Verbale legacy sospeso: riconciliare le qualifiche documentate prima della finalizzazione' USING ERRCODE='P3904';
 END IF;
END $f$;
REVOKE ALL ON FUNCTION cda14_private.verifica_pendente_legacy(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.collega_anagrafica_e_approva(p_id uuid, p_persona uuid, p_verifiche_confermate boolean, p_nota_interna text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 r public.richieste%ROWTYPE;
 p public.persone%ROWTYPE;
 s uuid;
 e text;
 minore boolean;
 tutore uuid;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) THEN
  RAISE EXCEPTION 'Accesso negato' USING ERRCODE='42501';
 END IF;
 PERFORM public.blocco_tess_p321();
 IF p_verifiche_confermate IS NOT TRUE OR length(btrim(coalesce(p_nota_interna,'')))<10 THEN
  RAISE EXCEPTION 'Confermare le verifiche preliminari';
 END IF;
 SELECT * INTO r FROM public.richieste WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR r.stato<>'in_verifica' OR r.persona_id IS NOT NULL THEN
  RAISE EXCEPTION 'Domanda non in verifica';
 END IF;
 minore:=r.data_nascita > (current_date-interval '18 years')::date;
 IF NOT r.presa_visione OR NOT r.flag_statuto OR NOT r.flag_privacy
  OR nullif(btrim(r.versione_statuto),'') IS NULL OR nullif(btrim(r.versione_privacy),'') IS NULL
  OR r.versione_statuto='DA_CONFIGURARE' OR r.versione_privacy='DA_CONFIGURARE'
 THEN RAISE EXCEPTION 'Presa visione mancante'; END IF;
 -- Serializes competing link writers, including legacy paths.
 LOCK TABLE public.collegamenti_persone IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO p FROM public.persone WHERE id=p_persona FOR UPDATE;
 IF NOT FOUND OR nullif(btrim(r.codice_fiscale),'') IS NULL
  OR upper(btrim(p.codice_fiscale)) IS DISTINCT FROM upper(btrim(r.codice_fiscale))
  OR lower(btrim(p.nome)) IS DISTINCT FROM lower(btrim(r.nome))
  OR lower(btrim(p.cognome)) IS DISTINCT FROM lower(btrim(r.cognome))
  OR p.data_nascita IS DISTINCT FROM r.data_nascita
 THEN RAISE EXCEPTION 'Identità non coincidente'; END IF;
 IF EXISTS (SELECT 1 FROM public.persone x WHERE x.id<>p.id
  AND (upper(btrim(x.codice_fiscale))=upper(btrim(r.codice_fiscale))
   OR (lower(btrim(x.nome))=lower(btrim(r.nome)) AND lower(btrim(x.cognome))=lower(btrim(r.cognome)) AND x.data_nascita=r.data_nascita)))
 THEN RAISE EXCEPTION 'Anagrafica potenzialmente duplicata: approvazione bloccata'; END IF;
 SELECT email INTO e FROM auth.users WHERE id=r.utente_id AND email_confirmed_at IS NOT NULL;
 IF nullif(btrim(e),'') IS NULL THEN RAISE EXCEPTION 'Account già associato: verifica necessaria'; END IF;
 SELECT id INTO STRICT s FROM public.stagioni WHERE attiva=true;
 IF minore THEN
  -- Existing authoritative guardian relation, with the verified login as
  -- holder of that guardian identity. Never infer guardianship from names.
  SELECT g.id INTO tutore
   FROM public.relazioni_tutori rt JOIN public.persone g ON g.id=rt.tutore_id
   JOIN public.collegamenti_persone cp ON cp.persona_id=g.id
   WHERE rt.minore_id=p.id AND cp.utente_id=r.utente_id AND cp.relazione='titolare'
    AND lower(btrim(g.nome))=lower(btrim(r.nome_tutore))
    AND lower(btrim(g.cognome))=lower(btrim(r.cognome_tutore))
    AND lower(btrim(rt.parentela))=lower(btrim(r.parentela_tutore))
    AND lower(btrim(g.email))=lower(btrim(e))
   FOR UPDATE OF rt,g;
  IF tutore IS NULL OR EXISTS(SELECT 1 FROM public.collegamenti_persone c
    WHERE c.persona_id=p.id AND c.utente_id=r.utente_id AND c.relazione<>'tutore')
  THEN RAISE EXCEPTION 'Collegamento tutore da verificare separatamente'; END IF;
  INSERT INTO public.collegamenti_persone(utente_id,persona_id,relazione)
   VALUES(r.utente_id,p.id,'tutore') ON CONFLICT(utente_id,persona_id) DO NOTHING;
  INSERT INTO public.ruoli_utente(utente_id,ruolo) VALUES(r.utente_id,'tutore') ON CONFLICT DO NOTHING;
 ELSE
  IF EXISTS (SELECT 1 FROM public.collegamenti_persone c WHERE
    (c.persona_id=p.id AND (c.utente_id<>r.utente_id OR c.relazione<>'titolare'))
    OR (c.utente_id=r.utente_id AND c.persona_id<>p.id AND c.relazione='titolare'))
   OR (nullif(btrim(p.email),'') IS NOT NULL AND lower(btrim(p.email))<>lower(btrim(e)))
  THEN RAISE EXCEPTION 'Account già associato: verifica necessaria'; END IF;
  INSERT INTO public.collegamenti_persone(utente_id,persona_id,relazione)
   VALUES(r.utente_id,p.id,'titolare') ON CONFLICT(utente_id,persona_id) DO NOTHING;
  INSERT INTO public.ruoli_utente(utente_id,ruolo) VALUES(r.utente_id,'socio') ON CONFLICT DO NOTHING;
 END IF;
 INSERT INTO public.adesioni(persona_id,stagione_id,stato)
 VALUES(p.id,s,'da_perfezionare') ON CONFLICT(persona_id,stagione_id) DO NOTHING;
 UPDATE public.richieste SET stato='approvata',persona_id=p.id,
  nota_pubblica='La domanda è stata approvata. Consulta la tua posizione associativa.',
  esaminatore_id=auth.uid(),esaminata_il=now(),modificato_il=now() WHERE id=r.id;
 INSERT INTO public.eventi_pratica(richiesta_id,attore_id,evento,nota_interna)
 VALUES(r.id,auth.uid(),'approvata','Collegamento esplicito ad anagrafica esistente: '||btrim(p_nota_interna));
END $function$
;
CREATE OR REPLACE FUNCTION public.finalizza_verbale_cda(p_verbale uuid, p_percorso_pdf text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.cda_verbali%rowtype;
begin
 if not (public.is_staff() or public.is_board()) then raise exception 'Non autorizzato'; end if;
 PERFORM public.blocco_tess_p321();
 select * into v from public.cda_verbali where id=p_verbale for update;
 if not found or v.stato<>'in_approvazione' or p_percorso_pdf is null or
 p_percorso_pdf not in (v.id::text||'/definitivo.pdf',regexp_replace(v.percorso_docx,'[.]docx$','.deliberato.pdf')) or
 not exists(select 1 from public.cda_votanti where verbale_id=v.id) or
 not exists(select 1 from storage.objects where bucket_id='sesto-cda' and name=p_percorso_pdf) or
 (select count(*) from public.cda_voti where verbale_id=v.id)<>
 (select count(*) from public.cda_votanti where verbale_id=v.id)
 then raise exception 'Quorum / documento non valido'; end if;
 PERFORM cda14_private.verifica_pendente_legacy(v.id);
 update public.cda_verbali set stato='approvato',approvato_il=now(),percorso_pdf=p_percorso_pdf where id=v.id;
 update public.adesioni set stato='attiva',data_approvazione=now(),verbale_cda_id=v.id
 where id in(select adesione_id from public.cda_adesioni where verbale_id=v.id) and stato='da_perfezionare';
 if (select count(*) from public.cda_adesioni where verbale_id=v.id)<>
 (select count(*) from public.adesioni where verbale_cda_id=v.id) then raise exception 'Adesioni non approvabili'; end if;
end $function$
;
CREATE OR REPLACE FUNCTION public.prepara_verbale_cda(p_verbale uuid, p_adesioni uuid[] DEFAULT ARRAY[]::uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.cda_verbali%rowtype; n int; v_selected int;
begin
 if not public.is_staff() then raise exception 'Solo staff'; end if;
 PERFORM public.blocco_tess_p321();
 select * into v from public.cda_verbali where id=p_verbale for update;
 if not found or v.stato<>'bozza' then raise exception 'Verbale non modificabile'; end if;
 if coalesce(array_length(p_adesioni,1),0)>0 and v.tipo='Gestione Ordinaria / Altro' then raise exception 'Tipo verbale incompatibile'; end if;
 insert into public.cda_votanti(verbale_id,utente_id,persona_id)
 select v.id,cp.utente_id,c.persona_id from public.cda_componenti c
 join public.collegamenti_persone cp on cp.persona_id=c.persona_id and cp.relazione='titolare'
 join public.ruoli_utente r on r.utente_id=cp.utente_id and r.ruolo='consigliere_cda'::public.ruolo_app
 where c.dal<=v.data_consiglio and c.al>=v.data_consiglio;
 get diagnostics n=row_count;
 if n=0 then raise exception 'Nessun consigliere autenticato per la seduta'; end if;
 if exists(select 1 from public.cda_componenti c where c.dal<=v.data_consiglio and c.al>=v.data_consiglio
 and not exists(select 1 from public.cda_votanti x where x.verbale_id=v.id and x.persona_id=c.persona_id))
 then raise exception 'Un consigliere in carica non ha un account collegato'; end if;
 if coalesce(array_length(p_adesioni,1),0)>0 then
  select count(*) into v_selected from public.adesioni where id=any(p_adesioni) and stato='da_perfezionare';
  if v_selected<>cardinality(p_adesioni) or v_selected<> (select count(distinct x) from unnest(p_adesioni) x) then raise exception 'Adesioni non valide o duplicate'; end if;
  insert into public.cda_adesioni(verbale_id,adesione_id) select v.id,unnest(p_adesioni);
 end if;
 update public.cda_verbali set stato='in_approvazione' where id=v.id;
end $function$
;
CREATE OR REPLACE FUNCTION public.sostituisci_verbale(p_vecchio uuid, p_docx text, p_nuovo uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.cda_verbali%rowtype; ids uuid[]; path text:=p_nuovo::text||'/bozza.docx';
begin
 if not public.is_staff() then raise exception 'Solo segreteria'; end if;
 PERFORM public.blocco_tess_p321();
 select * into v from public.cda_verbali where id=p_vecchio for update;
 if not found or v.percorso_docx<>p_docx or v.stato not in ('approvato','in_approvazione') or exists(select 1 from public.cda_verbali where precedente_id=v.id)
 or not exists(select 1 from storage.objects where bucket_id='sesto-cda' and name=path)
 or not exists(select 1 from storage.objects where bucket_id='sesto-cda' and name=p_nuovo::text||'/bozza.anteprima.pdf')
 then raise exception 'Versione non disponibile'; end if;
 insert into public.cda_verbali(id,precedente_id,data_consiglio,oggetto,tipo,percorso_docx,creato_da) values(p_nuovo,v.id,v.data_consiglio,v.oggetto,v.tipo,path,auth.uid());
 if v.stato='in_approvazione' then
  select array_agg(adesione_id) into ids from public.cda_adesioni where verbale_id=v.id;
  update public.cda_verbali set stato='sostituito',adesioni_storiche=ids where id=v.id;
  delete from public.cda_adesioni where verbale_id=v.id;
 end if;
 perform public.prepara_verbale_cda(p_nuovo,coalesce(ids,'{}'));
end $function$
;
CREATE OR REPLACE FUNCTION public.valuta_domanda(p_id uuid, p_esito text, p_messaggio text DEFAULT NULL::text, p_nota_interna text DEFAULT NULL::text, p_verifiche_confermate boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_r public.richieste%rowtype;
  v_persona_id uuid;
  v_tutore_id uuid;
  v_stagione uuid;
  v_email text;
  v_minore boolean;
begin
  if not public.is_staff() then raise exception 'Accesso negato'; end if;
 PERFORM public.blocco_tess_p321();
  select * into v_r from public.richieste where id=p_id for update;
  if not found or v_r.stato <> 'in_verifica' then
    raise exception 'Domanda non in verifica';
  end if;
  if p_esito not in ('approvata','integrazione','respinta') then
    raise exception 'Esito non riconosciuto';
  end if;
  if p_esito = 'integrazione' and length(btrim(coalesce(p_messaggio,''))) < 10 then
    raise exception 'Indicare i dati da integrare (almeno 10 caratteri)';
  end if;
  if p_esito = 'respinta' and length(btrim(coalesce(p_nota_interna,''))) < 10 then
    raise exception 'Motivazione interna obbligatoria (almeno 10 caratteri)';
  end if;
  if p_esito = 'approvata' then
    if p_verifiche_confermate is not true then raise exception 'Confermare le verifiche preliminari'; end if;
    if not v_r.presa_visione then raise exception 'Presa visione mancante'; end if;
    select id into v_stagione from public.stagioni where attiva=true;
    if v_stagione is null then raise exception 'Configurare una stagione attiva'; end if;
    -- Non collegare mai automaticamente una pratica a un omonimo o CF esistente:
    -- la segreteria deve risolvere esplicitamente ogni duplicazione.
    if (v_r.codice_fiscale is not null and exists (
      select 1 from public.persone where upper(codice_fiscale)=upper(v_r.codice_fiscale)
    )) or exists (
      select 1 from public.persone where lower(nome)=lower(v_r.nome)
        and lower(cognome)=lower(v_r.cognome) and data_nascita=v_r.data_nascita
    ) then raise exception 'Anagrafica potenzialmente duplicata: approvazione bloccata'; end if;

    select email into v_email from auth.users where id=v_r.utente_id;
    v_minore := v_r.data_nascita > (current_date - interval '18 years')::date;
    insert into public.persone(nome,cognome,data_nascita,luogo_nascita,codice_fiscale,
      indirizzo,cap,comune,email,telefono)
    values(v_r.nome,v_r.cognome,v_r.data_nascita,v_r.luogo_nascita,v_r.codice_fiscale,
      v_r.indirizzo,v_r.cap,v_r.comune,case when not v_minore then v_email end,v_r.telefono)
    returning id into v_persona_id;

    if v_minore then
      insert into public.persone(nome,cognome,email,telefono)
      values(v_r.nome_tutore,v_r.cognome_tutore,v_email,v_r.telefono)
      returning id into v_tutore_id;
      insert into public.collegamenti_persone(utente_id,persona_id,relazione)
        values(v_r.utente_id,v_tutore_id,'titolare'), (v_r.utente_id,v_persona_id,'tutore');
      insert into public.relazioni_tutori(minore_id,tutore_id,parentela)
        values(v_persona_id,v_tutore_id,v_r.parentela_tutore);
      insert into public.ruoli_utente(utente_id,ruolo) values(v_r.utente_id,'tutore') on conflict do nothing;
    else
      insert into public.collegamenti_persone(utente_id,persona_id,relazione)
        values(v_r.utente_id,v_persona_id,'titolare');
      insert into public.ruoli_utente(utente_id,ruolo) values(v_r.utente_id,'socio') on conflict do nothing;
    end if;
    insert into public.adesioni(persona_id,stagione_id,stato)
      values(v_persona_id,v_stagione,'da_perfezionare');
  end if;

  update public.richieste set
    stato=case p_esito when 'integrazione' then 'integrazione_richiesta'::public.stato_domanda
      when 'respinta' then 'respinta'::public.stato_domanda
      else 'approvata'::public.stato_domanda end,
    nota_pubblica=case when p_esito='integrazione' then btrim(p_messaggio)
      when p_esito='respinta' then 'La domanda non è stata accolta. Contatta la segreteria per informazioni.'
      else 'La domanda è stata approvata. La posizione associativa è da perfezionare.' end,
    persona_id=case when p_esito='approvata' then v_persona_id else persona_id end,
    esaminatore_id=auth.uid(), esaminata_il=now(), modificato_il=now()
  where id=p_id;
  insert into public.eventi_pratica(richiesta_id,attore_id,evento,nota_interna)
    values(p_id,auth.uid(),p_esito,nullif(btrim(p_nota_interna),''));
end;
$function$
;
COMMIT;