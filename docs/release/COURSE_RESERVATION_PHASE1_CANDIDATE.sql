-- CANDIDATA DI SVILUPPO, NON APPLICARE IN PRODUZIONE.
-- Fase 1: prenotazione amministrativa, mai idoneità didattica.
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE public.iscrizioni_corsi IN ACCESS EXCLUSIVE MODE;
DO $preflight$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.valida_nuova_iscrizione_guidata()') AND NOT prosecdef AND proconfig=ARRAY['search_path=""'] AND md5(replace(prosrc,chr(13),''))='472b59b79d671e1fc6891f733c2589cc') THEN
  RAISE EXCEPTION 'Schema non corrispondente alla base 7bc95ba: riconciliare prima di procedere';
 END IF;
END
$preflight$;
ALTER TABLE public.iscrizioni_corsi ADD COLUMN riserva_autorizzata_il timestamptz;
COMMENT ON COLUMN public.iscrizioni_corsi.riserva_autorizzata_il IS 'Data immutabile di autorizzazione amministrativa della riserva; non prova idoneità. Operatore nel registro_operazioni.';
CREATE FUNCTION public.proteggi_iscrizione_riserva() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $fn$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.riserva_autorizzata_il IS DISTINCT FROM OLD.riserva_autorizzata_il OR (OLD.riserva_autorizzata_il IS NOT NULL AND NEW.iscritta_il IS DISTINCT FROM OLD.iscritta_il) THEN
   RAISE EXCEPTION 'Autorizzazione della riserva immutabile' USING ERRCODE='P3851';
  END IF;
  IF OLD.riserva_autorizzata_il IS NOT NULL AND NEW.stato IS DISTINCT FROM OLD.stato THEN
   -- Fail closed finché il gate didattico dinamico non è implementato e collaudato.
   IF NEW.stato NOT IN ('ritirato','respinto') THEN
    RAISE EXCEPTION 'Riserva non ancora abilitabile alla frequenza' USING ERRCODE='P3852';
   END IF;
  END IF;
  RETURN NEW;
 END IF;
 IF NEW.riserva_autorizzata_il IS NULL THEN RETURN NEW; END IF;
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false)
    OR NOT coalesce(public.account_corrente_abilitato(),false) THEN
  RAISE EXCEPTION 'Autorizzazione riservata alla segreteria' USING ERRCODE='42501';
 END IF;
 IF NEW.stato<>'in_attesa' THEN
  RAISE EXCEPTION 'La riserva non abilita la frequenza' USING ERRCODE='P3852';
 END IF;
 NEW.riserva_autorizzata_il:=clock_timestamp();
 NEW.iscritta_il:=NEW.riserva_autorizzata_il;
 RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.proteggi_iscrizione_riserva() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aab_proteggi_iscrizione_riserva
 BEFORE INSERT OR UPDATE ON public.iscrizioni_corsi
 FOR EACH ROW EXECUTE FUNCTION public.proteggi_iscrizione_riserva();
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
 if tg_op='INSERT' and (new.stato not in ('in_attesa','iscritto') or (new.stato='in_attesa' and public.is_staff() and not public.owns_person(new.persona_id) and new.riserva_autorizzata_il is null)) then
  raise exception 'Stato iniziale non valido' using errcode='P3413';
 end if;
 if new.stato in ('in_attesa','iscritto') then
  select e.stagione_id,e.stato into v_stagione,v_stato from public.edizioni_corsi e where e.id=new.edizione_id;
  if not found or v_stato not in ('programmato','attivo') then raise exception 'Edizione non aperta' using errcode='P3413'; end if;
  if new.stato='iscritto' and not exists(select 1 from public.gest_soci_iscrivibili s where s.persona_id=new.persona_id and s.stagione_id=v_stagione) then
   raise exception 'Adesione attiva e tessera valida nella stagione obbligatorie' using errcode='P3413';
  end if;
  if new.stato='in_attesa' and not exists(select 1 from public.adesioni a where a.persona_id=new.persona_id and a.stagione_id=v_stagione and a.stato in ('attiva','da_perfezionare'))
   and not (new.riserva_autorizzata_il is not null and public.is_staff() and not exists(select 1 from public.adesioni a where a.persona_id=new.persona_id and a.stagione_id=v_stagione)) then
   raise exception 'Adesione associativa della stagione non presente' using errcode='P3413';
  end if;
 end if;
 return new;
end $function$;
CREATE OR REPLACE VIEW public.gest_elenco_iscrizioni_corsi
 WITH (security_invoker=true) AS
 SELECT t.id,t.edizione_id,t.persona_id,t.stato,t.iscritta_il,t.note,
        p.cognome AS sort_cognome,p.nome AS sort_nome,t.riserva_autorizzata_il
 FROM public.iscrizioni_corsi t LEFT JOIN public.persone p ON p.id=t.persona_id;
COMMIT;
