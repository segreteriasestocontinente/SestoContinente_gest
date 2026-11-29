-- P0 / candidate for isolated QA only. Not an automatically applied migration.
-- Link existing identity only after staff attestation; do not merge records.
-- Minors require a recorded guardian relation and verified guardian account.
BEGIN;
CREATE OR REPLACE FUNCTION public.collega_anagrafica_e_approva(
 p_id uuid,p_persona uuid,p_verifiche_confermate boolean,p_nota_interna text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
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
END $$;
REVOKE ALL ON FUNCTION public.collega_anagrafica_e_approva(uuid,uuid,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.collega_anagrafica_e_approva(uuid,uuid,boolean,text) TO authenticated;
-- Existing approval triggers must fill missing data only, never overwrite a
-- person's historical identity or an already recorded emergency contact.
CREATE OR REPLACE FUNCTION public.trasferisci_nascita_domanda_v13() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF OLD.stato IS DISTINCT FROM NEW.stato AND NEW.stato='approvata' AND NEW.persona_id IS NOT NULL
 AND NEW.stato_nascita IS NOT NULL THEN
 UPDATE public.persone SET provincia_nascita=coalesce(provincia_nascita,NEW.provincia_nascita),
  stato_nascita=coalesce(stato_nascita,NEW.stato_nascita),
  sesso_cf=coalesce(sesso_cf,NEW.sesso_cf),
  codice_catastale_nascita=coalesce(codice_catastale_nascita,NEW.codice_catastale_nascita)
 WHERE id=NEW.persona_id;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.trasferisci_contatto() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF NEW.stato='approvata' AND OLD.stato IS DISTINCT FROM NEW.stato AND NEW.persona_id IS NOT NULL
 AND NEW.emergenza_nome IS NOT NULL THEN
 INSERT INTO public.contatti_emergenza(persona_id,nominativo,telefono)
 VALUES(NEW.persona_id,NEW.emergenza_nome,NEW.emergenza_telefono)
 ON CONFLICT(persona_id) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
COMMIT;
-- Remaining: explicit staff UI, no-CF and minors/tutors, verified email
-- mismatch recovery, document authorization tests, declaration versions,
-- exact current schema replay, concurrent legacy writes and deadlock tests.
