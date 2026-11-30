-- P322 candidate only; never run against production without separate approval.
BEGIN;
-- Independent validation, including Italian tax-code checksum, without trusting client errors.
CREATE FUNCTION sesto_internal.valida_riga_storica_p322(d jsonb, tipo text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $p322$
DECLARE cf text:=upper(btrim(d->>'codice_fiscale')); chars text:='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
 odds int[]:=ARRAY[1,0,5,7,9,13,15,17,19,21,1,0,5,7,9,13,15,17,19,21,2,4,18,20,11,3,6,8,12,14,16,10,22,25,24,23];
 total int:=0; idx int; ch text; field text; val text;
BEGIN
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR cf IS NULL OR cf !~ '^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$' THEN RETURN false; END IF;
 FOR i IN 1..15 LOOP
  ch:=substr(cf,i,1);idx:=strpos(chars,ch);
  total:=total+CASE WHEN i%2=1 THEN odds[idx] WHEN idx<=10 THEN idx-1 ELSE idx-11 END;
 END LOOP;
 IF chr(65+total%26)<>substr(cf,16,1) THEN RETURN false; END IF;
 IF tipo='soci' THEN
  IF nullif(btrim(d->>'nome'),'') IS NULL OR nullif(btrim(d->>'cognome'),'') IS NULL THEN RETURN false; END IF;
  FOREACH field IN ARRAY ARRAY['provincia_nascita','provincia_residenza'] LOOP
   val:=coalesce(d->>field,'');IF val<>'' AND val !~ '^[A-Z]{2}$' THEN RETURN false; END IF;
  END LOOP;
  FOREACH field IN ARRAY ARRAY['stato_nascita','stato_residenza'] LOOP
   IF length(coalesce(d->>field,''))>15 THEN RETURN false; END IF;
  END LOOP;
  val:=coalesce(d->>'email','');IF val<>'' AND val !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN RETURN false; END IF;
  val:=coalesce(d->>'data_nascita','');
 ELSIF tipo='corsi' THEN
  IF coalesce(d->>'edizione_id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' OR nullif(btrim(d->>'brevetto'),'') IS NOT NULL THEN RETURN false; END IF;
  val:=coalesce(d->>'data_brevetto','');
 ELSE RETURN false;
 END IF;
 IF val<>'' THEN
  IF val !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR to_char(val::date,'YYYY-MM-DD')<>val THEN RETURN false; END IF;
 END IF;
 RETURN true;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN false;
END $p322$;
REVOKE ALL ON FUNCTION sesto_internal.valida_riga_storica_p322(jsonb,text) FROM PUBLIC,anon,authenticated;
-- Prevent direct insertion of extra rows while a batch is being committed.
CREATE FUNCTION public.blocca_righe_importazione_p322() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $p322$
DECLARE v text;
BEGIN
 SELECT stato INTO v FROM public.importazioni_batch WHERE id=NEW.batch_id FOR UPDATE;
 IF v IS DISTINCT FROM 'anteprima' OR NEW.importato_id IS NOT NULL THEN RAISE EXCEPTION 'Lotto non modificabile' USING ERRCODE='22023'; END IF;
 RETURN NEW;
END $p322$;
REVOKE ALL ON FUNCTION public.blocca_righe_importazione_p322() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER blocca_righe_importazione_p322 BEFORE INSERT ON public.importazioni_righe FOR EACH ROW EXECUTE FUNCTION public.blocca_righe_importazione_p322();
CREATE OR REPLACE FUNCTION public.valida_nuova_iscrizione_guidata()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_stagione uuid; v_stato text;
begin
 if tg_op='UPDATE' and new.stato is not distinct from old.stato and new.persona_id is not distinct from old.persona_id and new.edizione_id is not distinct from old.edizione_id then return new; end if;
 if tg_op='UPDATE' then
  if new.persona_id is distinct from old.persona_id or new.edizione_id is distinct from old.edizione_id then
   raise exception 'Non è possibile riassegnare una iscrizione' using errcode='P3413';
  end if;
  if old.stato='concluso' and new.stato<>'concluso' then raise exception 'Iscrizione conclusa' using errcode='P3413'; end if;
 end if;
 -- Only the owner executing the validated historical batch may import a completed enrollment.
 if tg_op='INSERT' AND new.stato='concluso' AND current_user='postgres'
 AND new.note='Importazione storico corsi'
 AND EXISTS(SELECT 1 FROM public.importazioni_batch b JOIN public.importazioni_righe r ON r.batch_id=b.id
 JOIN public.persone p ON upper(p.codice_fiscale)=upper(btrim(r.dati->>'codice_fiscale'))
 JOIN public.edizioni_corsi e ON e.id=new.edizione_id
 WHERE b.id::text=current_setting('sesto.importazione_storica_p322',true) AND b.tipo='corsi' AND b.stato='anteprima'
 AND r.importato_id IS NULL AND p.id=new.persona_id AND r.dati->>'edizione_id'=new.edizione_id::text
 AND e.stato='concluso' AND e.fine<=(now() AT TIME ZONE 'Europe/Rome')::date)
 THEN RETURN NEW; END IF;
 if tg_op='INSERT' and (new.stato not in ('in_attesa','iscritto') or (new.stato='in_attesa' and public.is_staff() and not public.owns_person(new.persona_id))) then
  raise exception 'Stato iniziale non valido' using errcode='P3413';
 end if;
 if new.stato in ('in_attesa','iscritto') then
  select e.stagione_id,e.stato into v_stagione,v_stato from public.edizioni_corsi e where e.id=new.edizione_id;
  if not found or v_stato not in ('programmato','attivo') then raise exception 'Edizione non aperta' using errcode='P3413'; end if;
  if new.stato='iscritto' and not exists(select 1 from public.gest_soci_iscrivibili s where s.persona_id=new.persona_id and s.stagione_id=v_stagione) then
   raise exception 'Adesione attiva e tessera valida nella stagione obbligatorie' using errcode='P3413';
  end if;
  if new.stato='in_attesa' and not exists(select 1 from public.adesioni a where a.persona_id=new.persona_id and a.stagione_id=v_stagione and a.stato in ('attiva','da_perfezionare')) then
   raise exception 'Adesione associativa della stagione non presente' using errcode='P3413';
  end if;
 end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.conferma_importazione(p_batch uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.importazioni_batch%rowtype;r public.importazioni_righe%rowtype; p uuid;e uuid;n int:=0;oldp uuid;v text;
begin
 if not public.is_staff() then raise exception 'Non autorizzato'; end if;
 select * into b from public.importazioni_batch where id=p_batch for update;
 if not found or b.stato<>'anteprima' then raise exception 'Importazione non disponibile'; end if;
 if exists(select 1 from public.importazioni_righe where batch_id=p_batch and jsonb_array_length(errori)>0)
 then raise exception 'Correggere prima le righe in quarantena'; end if;
 if not exists(select 1 from public.importazioni_righe where batch_id=p_batch) then raise exception 'File vuoto'; end if;
 if (select count(*) from public.importazioni_righe where batch_id=p_batch)>1000 then raise exception 'Lotto troppo grande' USING ERRCODE='22023'; end if;
 IF EXISTS(SELECT 1 FROM public.importazioni_righe WHERE batch_id=p_batch AND (importato_id IS NOT NULL OR NOT sesto_internal.valida_riga_storica_p322(dati,b.tipo))) THEN
  RAISE EXCEPTION 'Dati storici non validi: correggere il lotto' USING ERRCODE='22023';
 END IF;
 PERFORM set_config('sesto.importazione_storica_p322',p_batch::text,true);
 for r in select * from public.importazioni_righe where batch_id=p_batch order by numero loop
  v:=upper(btrim(r.dati->>'codice_fiscale'));
  if v is null or v !~ '^[A-Z0-9]{16}$' then raise exception 'Codice fiscale non valido'; end if;
  if b.tipo='soci' then
   if not b.base_documentale_verificata then raise exception 'Base documentale delle dichiarazioni storiche non attestata'; end if;
   if exists(select 1 from public.persone where upper(codice_fiscale)=v) then raise exception 'Codice fiscale già presente'; end if;
   insert into public.persone(nome,cognome,codice_fiscale,data_nascita,luogo_nascita,email,telefono,
       provincia_nascita,stato_nascita,provincia_residenza,stato_residenza)
   values(r.dati->>'nome',r.dati->>'cognome',v,nullif(r.dati->>'data_nascita','')::date,
     nullif(r.dati->>'luogo_nascita',''),nullif(r.dati->>'email',''),nullif(r.dati->>'telefono',''),
     nullif(upper(r.dati->>'provincia_nascita'),''),nullif(r.dati->>'stato_nascita',''),
     nullif(upper(r.dati->>'provincia_residenza'),''),nullif(r.dati->>'stato_residenza','')) returning id into p;
   insert into public.provenienza_accettazioni_storiche(persona_id,statuto_accettato,informativa_ricevuta,fonte,verifica_documentale)
   values(p,true,true,'importazione_storica_access',true);
  else
   select id into p from public.persone where upper(codice_fiscale)=v;
   if p is null then raise exception 'Allievo assente in anagrafica'; end if;
   e:=(r.dati->>'edizione_id')::uuid;
   if not exists(select 1 from public.edizioni_corsi where id=e and stato='concluso' and fine<=(now() AT TIME ZONE 'Europe/Rome')::date) then raise exception 'Edizione storica conclusa obbligatoria' USING ERRCODE='22023'; end if;
   if exists(select 1 from public.iscrizioni_corsi where edizione_id=e and persona_id=p) then raise exception 'Iscrizione già esistente'; end if;
   insert into public.iscrizioni_corsi(edizione_id,persona_id,stato,note)
   values(e,p,'concluso','Importazione storico corsi') returning id into oldp;
   if nullif(r.dati->>'brevetto','') is not null then
    insert into public.brevetti_allievi(persona_id,titolo,ottenuto_il) values(p,r.dati->>'brevetto',nullif(r.dati->>'data_brevetto','')::date);
   end if;
   p:=oldp;
  end if;
  update public.importazioni_righe set importato_id=p where id=r.id;
  n:=n+1;
 end loop;
 update public.importazioni_batch set stato='importato' where id=p_batch;
 PERFORM set_config('sesto.importazione_storica_p322','',true);
 return n;
end $function$;

-- Restrict metadata mutations, while the existing trusted read and mail workers continue.
CREATE FUNCTION public.proteggi_notifica_p322() RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $p322$
BEGIN
 IF current_user='authenticated' AND (NEW.id,NEW.utente_id,NEW.tipo,NEW.riferimento,NEW.letta_il,NEW.email_inviata_il,NEW.creata_il)
 IS DISTINCT FROM (OLD.id,OLD.utente_id,OLD.tipo,OLD.riferimento,OLD.letta_il,OLD.email_inviata_il,OLD.creata_il)
 THEN RAISE EXCEPTION 'Metadati della notifica protetti' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $p322$;
REVOKE ALL ON FUNCTION public.proteggi_notifica_p322() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER proteggi_notifica_p322 BEFORE UPDATE ON public.notifiche FOR EACH ROW EXECUTE FUNCTION public.proteggi_notifica_p322();
-- Link the stable account ID, locking the selected Auth row and validating the email shown.
CREATE FUNCTION public.collega_account_uuid_p322(p_utente uuid,p_email_attesa text,p_persona uuid,p_relazione text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $p322$
DECLARE v_email text;
BEGIN
 IF NOT public.is_admin() THEN RAISE EXCEPTION 'Solo amministratore' USING ERRCODE='42501'; END IF;
 IF p_relazione NOT IN ('titolare','tutore') OR p_relazione IS NULL OR NOT EXISTS(SELECT 1 FROM public.persone WHERE id=p_persona) THEN RAISE EXCEPTION 'Dati non validi' USING ERRCODE='22023'; END IF;
 SELECT email INTO v_email FROM auth.users WHERE id=p_utente AND email_confirmed_at IS NOT NULL AND deleted_at IS NULL AND (banned_until IS NULL OR banned_until<=now()) FOR UPDATE;
 IF v_email IS NULL OR lower(v_email) IS DISTINCT FROM lower(btrim(p_email_attesa)) THEN RAISE EXCEPTION 'Account cambiato, riaprire la scheda' USING ERRCODE='40001'; END IF;
 INSERT INTO public.collegamenti_persone(utente_id,persona_id,relazione) VALUES(p_utente,p_persona,p_relazione) ON CONFLICT(utente_id,persona_id) DO UPDATE SET relazione=excluded.relazione;
END $p322$;
REVOKE ALL ON FUNCTION public.collega_account_uuid_p322(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.collega_account_uuid_p322(uuid,text,uuid,text) TO authenticated;
-- Preserve existing relationships, but prevent new impossible family records.
CREATE FUNCTION public.valida_legame_tutore_p322() RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $p322$
DECLARE child_date date; guardian_date date; today date:=(now() AT TIME ZONE 'Europe/Rome')::date;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.minore_id,NEW.tutore_id) IS NOT DISTINCT FROM (OLD.minore_id,OLD.tutore_id) THEN RETURN NEW; END IF;
 SELECT data_nascita INTO child_date FROM public.persone WHERE id=NEW.minore_id;
 SELECT data_nascita INTO guardian_date FROM public.persone WHERE id=NEW.tutore_id;
 IF child_date IS NULL OR guardian_date IS NULL OR child_date>today OR child_date<=(today-interval '18 years')::date OR guardian_date>(today-interval '18 years')::date
 THEN RAISE EXCEPTION 'Verificare minore e tutore maggiorenne' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $p322$;
REVOKE ALL ON FUNCTION public.valida_legame_tutore_p322() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER valida_legame_tutore_p322 BEFORE INSERT OR UPDATE OF minore_id,tutore_id ON public.relazioni_tutori FOR EACH ROW EXECUTE FUNCTION public.valida_legame_tutore_p322();

-- AUD-023: durable staff-only reservation before Storage write; preserve historical versions.
CREATE TABLE public.cda_caricamenti_p322 (
 id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{64}$'),
 verbale_id uuid NOT NULL, percorso_docx text NOT NULL UNIQUE,
 operazione text NOT NULL CHECK (operazione IN ('nuovo','modifica','sostituzione')),
 creato_da uuid NOT NULL, creato_il timestamptz NOT NULL DEFAULT now(), concluso_il timestamptz,
 CHECK (split_part(percorso_docx,'/',1)=verbale_id::text AND
  ((operazione='modifica' AND split_part(percorso_docx,'/',2) ~ '^revisione-[0-9a-f-]{36}[.]docx$') OR
   (operazione IN ('nuovo','sostituzione') AND split_part(percorso_docx,'/',2)='bozza.docx')) AND
  split_part(percorso_docx,'/',3)='')
);
ALTER TABLE public.cda_caricamenti_p322 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cda_caricamenti_p322 FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.cda_caricamenti_p322 TO authenticated;
GRANT INSERT(id,verbale_id,percorso_docx,operazione,creato_da) ON public.cda_caricamenti_p322 TO authenticated;
CREATE POLICY cda_caricamenti_staff_read_p322 ON public.cda_caricamenti_p322 FOR SELECT TO authenticated USING (public.is_staff() AND public.account_corrente_abilitato());
CREATE POLICY cda_caricamenti_staff_insert_p322 ON public.cda_caricamenti_p322 FOR INSERT TO authenticated WITH CHECK (public.is_staff() AND public.account_corrente_abilitato() AND creato_da=auth.uid() AND concluso_il IS NULL);
CREATE FUNCTION public.conferma_caricamento_cda_p322(p_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $p322$
DECLARE r public.cda_caricamenti_p322%ROWTYPE;
BEGIN
 IF NOT public.is_staff() OR NOT public.account_corrente_abilitato() THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.cda_caricamenti_p322 WHERE id=p_id AND creato_da=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Prenotazione non disponibile' USING ERRCODE='42501'; END IF;
 IF r.concluso_il IS NOT NULL THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cda_verbali v WHERE v.id=r.verbale_id AND v.percorso_docx=r.percorso_docx)
 OR (SELECT count(*) FROM storage.objects o WHERE o.bucket_id='sesto-cda' AND o.name IN (r.percorso_docx,regexp_replace(r.percorso_docx,'[.]docx$','.anteprima.pdf'),regexp_replace(r.percorso_docx,'[.]docx$','.deliberato.pdf')))<>3
 THEN RAISE EXCEPTION 'Registrazione o file incompleti' USING ERRCODE='22023'; END IF;
 UPDATE public.cda_caricamenti_p322 SET concluso_il=now() WHERE id=p_id;
END $p322$;
REVOKE ALL ON FUNCTION public.conferma_caricamento_cda_p322(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.conferma_caricamento_cda_p322(text) TO authenticated;
COMMIT;
