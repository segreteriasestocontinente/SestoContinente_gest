-- Consolidated P0 release candidate. Isolated QA only; not a deployed migration.
-- All six changes succeed or roll back together. No historical data rewrites.
BEGIN;

-- P0_ANAGRAFICA_UNICA_CANDIDATE
DO $$
BEGIN
 IF EXISTS (
   SELECT upper(btrim(codice_fiscale)) FROM public.persone
   WHERE codice_fiscale IS NOT NULL
   GROUP BY 1 HAVING count(*) > 1
 ) THEN
   RAISE EXCEPTION 'Conflitti CF normalizzato: riconciliazione manuale necessaria';
 END IF;
END $$;
CREATE UNIQUE INDEX persone_cf_normalizzato_univoco
 ON public.persone (upper(btrim(codice_fiscale)))
 WHERE codice_fiscale IS NOT NULL;

-- P0_DUPLICATI_TRASVERSALI_CANDIDATE
CREATE UNIQUE INDEX attrezzature_codice_normalizzato_univoco
 ON public.attrezzature (upper(btrim(codice)));
CREATE UNIQUE INDEX certificati_documento_univoco
 ON public.certificati_medici (documento_id) WHERE documento_id IS NOT NULL;
-- One personal account per identity, one identity per personal account.
-- Tutor links are intentionally excluded: they can legitimately be multiple.
CREATE UNIQUE INDEX collegamenti_un_titolare_per_persona
 ON public.collegamenti_persone (persona_id) WHERE relazione='titolare';
CREATE UNIQUE INDEX collegamenti_una_persona_per_titolare
 ON public.collegamenti_persone (utente_id) WHERE relazione='titolare';

-- P0_COLLEGAMENTO_ANAGRAFICA_CANDIDATE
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

-- P0_INCASSI_DISTINTI_CANDIDATE
ALTER FUNCTION public.registra_pagamento_guidato(uuid,uuid,uuid,numeric,date,text,text,text,uuid)
 RENAME TO registra_pagamento_guidato_interno_p0;
REVOKE ALL ON FUNCTION public.registra_pagamento_guidato_interno_p0(uuid,uuid,uuid,numeric,date,text,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.registra_pagamento_verificato(
 p_persona uuid,p_quota uuid,p_addebito uuid,p_importo numeric,p_data date,p_metodo text,
 p_riferimento text,p_note text,p_richiesta_id uuid,p_distinto boolean
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.is_staff(),false) THEN
  RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501';
 END IF;
 -- Lock the same debt as the original function, before checking similarity.
 IF p_quota IS NOT NULL AND p_addebito IS NULL THEN
  PERFORM 1 FROM public.quote_associative WHERE id=p_quota AND persona_id=p_persona FOR UPDATE;
 ELSIF p_addebito IS NOT NULL AND p_quota IS NULL THEN
  PERFORM 1 FROM public.addebiti_corsi a JOIN public.iscrizioni_corsi i ON i.id=a.iscrizione_id
  WHERE a.id=p_addebito AND i.persona_id=p_persona FOR UPDATE OF a;
 ELSE RAISE EXCEPTION 'Dati del pagamento non validi' USING ERRCODE='P3403';
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'Debito non associato alla persona' USING ERRCODE='P3403'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.pagamenti WHERE idempotency_key=p_richiesta_id)
 AND EXISTS(SELECT 1 FROM public.pagamenti
   WHERE persona_id=p_persona AND quota_id IS NOT DISTINCT FROM p_quota
    AND addebito_corso_id IS NOT DISTINCT FROM p_addebito
    AND importo=p_importo AND data_pagamento=p_data AND metodo=p_metodo)
 AND p_distinto IS NOT TRUE THEN
  RAISE EXCEPTION 'Versamento simile: verifica lo storico' USING ERRCODE='P3511';
 END IF;
 RETURN public.registra_pagamento_guidato_interno_p0(p_persona,p_quota,p_addebito,p_importo,p_data,p_metodo,p_riferimento,p_note,p_richiesta_id);
END $$;
CREATE FUNCTION public.registra_pagamento_guidato(
 p_persona uuid,p_quota uuid,p_addebito uuid,p_importo numeric,p_data date,p_metodo text,
 p_riferimento text,p_note text,p_richiesta_id uuid
) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT public.registra_pagamento_verificato(p_persona,p_quota,p_addebito,p_importo,p_data,p_metodo,p_riferimento,p_note,p_richiesta_id,false);
$$;
REVOKE ALL ON FUNCTION public.registra_pagamento_verificato(uuid,uuid,uuid,numeric,date,text,text,text,uuid,boolean) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.registra_pagamento_guidato(uuid,uuid,uuid,numeric,date,text,text,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.registra_pagamento_verificato(uuid,uuid,uuid,numeric,date,text,text,text,uuid,boolean) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.registra_pagamento_guidato(uuid,uuid,uuid,numeric,date,text,text,text,uuid) TO authenticated,service_role;

-- P0_IDENTITA_SENZA_CF_CANDIDATE
CREATE FUNCTION public.impedisci_identita_incompleta_duplicata_p0()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE n text; c text; e text; k text;
BEGIN
 n:=lower(regexp_replace(btrim(NEW.nome),'[[:space:]]+',' ','g'));
 c:=lower(regexp_replace(btrim(NEW.cognome),'[[:space:]]+',' ','g'));
 e:=nullif(lower(btrim(NEW.email)),'');
 IF TG_OP='UPDATE' AND (OLD.nome,OLD.cognome,OLD.data_nascita,OLD.email,OLD.codice_fiscale)
  IS NOT DISTINCT FROM (NEW.nome,NEW.cognome,NEW.data_nascita,NEW.email,NEW.codice_fiscale) THEN RETURN NEW; END IF;
 -- Lock all possible matching keys in a consistent order, including for
 -- records with CF. Under READ COMMITTED, a later check sees the prior commit.
 FOR k IN SELECT DISTINCT v FROM unnest(ARRAY[
   CASE WHEN NEW.data_nascita IS NOT NULL THEN 'p0:dob:'||jsonb_build_array(n,c,NEW.data_nascita)::text END,
   CASE WHEN e IS NOT NULL THEN 'p0:email:'||jsonb_build_array(n,c,e)::text END
 ]) AS q(v) WHERE v IS NOT NULL ORDER BY v
 LOOP PERFORM pg_advisory_xact_lock(hashtextextended(k,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM public.persone p
  WHERE p.id IS DISTINCT FROM NEW.id
   AND (nullif(btrim(NEW.codice_fiscale),'') IS NULL OR nullif(btrim(p.codice_fiscale),'') IS NULL)
   AND lower(regexp_replace(btrim(p.nome),'[[:space:]]+',' ','g'))=n
   AND lower(regexp_replace(btrim(p.cognome),'[[:space:]]+',' ','g'))=c
   AND ((NEW.data_nascita IS NOT NULL AND p.data_nascita=NEW.data_nascita)
      OR (e IS NOT NULL AND lower(btrim(p.email))=e
        AND (NEW.data_nascita IS NULL OR p.data_nascita IS NULL OR p.data_nascita=NEW.data_nascita))))
 THEN RAISE EXCEPTION 'Identità incompleta potenzialmente già presente' USING ERRCODE='P3512'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.impedisci_identita_incompleta_duplicata_p0() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER identita_incompleta_p0 BEFORE INSERT OR UPDATE OF nome,cognome,data_nascita,email,codice_fiscale ON public.persone
 FOR EACH ROW EXECUTE FUNCTION public.impedisci_identita_incompleta_duplicata_p0();

-- P0_DOCUMENTI_CONTENUTO_CANDIDATE
ALTER TABLE public.documenti ADD COLUMN impronta_invii_p0 text
 CHECK(impronta_invii_p0 IS NULL OR impronta_invii_p0 ~ '^[0-9a-f]{64}$');
CREATE UNIQUE INDEX documenti_contenuto_destinazione_p0
 ON public.documenti (ambito,visibilita,utente_id,persona_id,edizione_id,programma_versione_id,lower(btrim(categoria)),impronta_invii_p0)
 NULLS NOT DISTINCT WHERE impronta_invii_p0 IS NOT NULL AND categoria<>'Certificato medico';
CREATE UNIQUE INDEX certificati_contenuto_persona_p0
 ON public.documenti (persona_id,impronta_invii_p0)
 WHERE impronta_invii_p0 IS NOT NULL AND categoria='Certificato medico' AND persona_id IS NOT NULL;

-- P0: a member may not claim another person's document destination,
-- including the uniqueness namespace of a medical document fingerprint.
CREATE POLICY documenti_destinazione_persona_p0 ON public.documenti
 AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (public.is_staff() OR persona_id IS NULL OR public.owns_person(persona_id));

-- Direct client DML must never precede the RLS/financial validation path.
-- Guided payments and administrative correction run as SECURITY DEFINER.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pagamenti FROM anon, authenticated;

-- New document reservations and bytes are accepted only from the trusted server.
-- The session actor is supplied by the server, never taken from form fields.
CREATE FUNCTION public.riserva_documento_verificato_p0(p_attore uuid,p_dati jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE d public.documenti%ROWTYPE; v_id uuid; staff boolean; admin boolean; medico boolean; ext text; v_autore text;
BEGIN
 -- No JWT impersonation: Supabase reserves request.jwt.claim.* parameters.
 -- This function is executable only by service_role and its owner.
 IF p_attore IS NULL OR NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p_attore
 AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now()))
 OR EXISTS(SELECT 1 FROM public.eliminazioni_account_pendenti e WHERE e.utente_id=p_attore)
 THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 staff:=EXISTS(SELECT 1 FROM public.ruoli_utente WHERE utente_id=p_attore AND ruolo IN ('amministratore','segreteria'));
 admin:=EXISTS(SELECT 1 FROM public.ruoli_utente WHERE utente_id=p_attore AND ruolo='amministratore');
 SELECT * INTO d FROM jsonb_populate_record(NULL::public.documenti,p_dati);
 medico:=lower(btrim(d.categoria))='certificato medico';
 ext:=CASE d.mime WHEN 'application/pdf' THEN 'pdf' WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' END;
 IF d.caricato_da IS DISTINCT FROM p_attore OR nullif(btrim(d.nome),'') IS NULL OR length(d.nome)>150
 OR nullif(btrim(d.categoria),'') IS NULL OR length(d.categoria)>80 OR ext IS NULL
 OR d.impronta_invii_p0 IS NULL OR d.impronta_invii_p0 !~ '^[a-f0-9]{64}$'
 OR d.dimensione_bytes IS NULL OR d.dimensione_bytes<=0
 OR d.dimensione_bytes>(CASE WHEN medico THEN 10485760 ELSE 3145728 END)
 OR d.percorso_storage IS NULL
 OR d.percorso_storage !~ ('^'||p_attore::text||(CASE WHEN medico THEN '/certificati/' ELSE '/' END)||'[a-f0-9]{64}[.]'||ext||'$')
 THEN RAISE EXCEPTION 'Documento non valido' USING ERRCODE='22023'; END IF;
 IF medico THEN
  IF NOT coalesce(d.categoria='Certificato medico' AND d.ambito='personale' AND d.visibilita='proprietario'
    AND d.utente_id=p_attore AND d.persona_id IS NOT NULL AND d.edizione_id IS NULL AND d.programma_versione_id IS NULL
    AND d.mime IN ('application/pdf','image/jpeg') AND (staff OR EXISTS(SELECT 1 FROM public.collegamenti_persone c WHERE c.persona_id=d.persona_id AND c.utente_id=p_attore)),false)
  THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
 ELSE
  IF NOT staff AND NOT coalesce(d.ambito='personale' AND d.visibilita='proprietario' AND d.utente_id=p_attore AND d.persona_id IS NULL,false)
  THEN RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501'; END IF;
  IF NOT coalesce(
     (d.ambito='personale' AND d.utente_id IS NOT NULL AND d.visibilita IN ('staff','proprietario')
       AND d.edizione_id IS NULL AND d.programma_versione_id IS NULL
       AND (d.persona_id IS NULL OR EXISTS(SELECT 1 FROM public.collegamenti_persone c WHERE c.persona_id=d.persona_id AND c.utente_id=d.utente_id)))
     OR (d.ambito='amministrativo' AND d.visibilita='staff' AND num_nonnulls(d.utente_id,d.persona_id,d.edizione_id,d.programma_versione_id)=0)
     OR (d.ambito='associazione' AND (d.visibilita='staff' OR (d.visibilita='soci' AND admin)) AND num_nonnulls(d.utente_id,d.persona_id,d.edizione_id,d.programma_versione_id)=0)
     OR (d.ambito='didattica' AND d.utente_id IS NULL AND d.persona_id IS NULL AND num_nonnulls(d.edizione_id,d.programma_versione_id)>0
       AND (d.visibilita IN ('staff','istruttori') OR (d.visibilita='soci' AND d.edizione_id IS NOT NULL))),false)
  THEN RAISE EXCEPTION 'Destinazione non autorizzata' USING ERRCODE='42501'; END IF;
 END IF;
 INSERT INTO public.documenti(nome,categoria,ambito,visibilita,utente_id,persona_id,edizione_id,programma_versione_id,
  percorso_storage,mime,dimensione_bytes,caricato_da,scadenza_conservazione,impronta_invii_p0)
 VALUES(d.nome,d.categoria,d.ambito,d.visibilita,d.utente_id,d.persona_id,d.edizione_id,d.programma_versione_id,
  d.percorso_storage,d.mime,d.dimensione_bytes,p_attore,d.scadenza_conservazione,d.impronta_invii_p0) RETURNING id INTO v_id;
 -- The normal INSERT trigger has recorded the new row. Attribute that
 -- exact new audit event to the verified actor instead of a service JWT.
 SELECT coalesce((SELECT concat_ws(' ',p.nome,p.cognome) FROM public.collegamenti_persone cp JOIN public.persone p ON p.id=cp.persona_id
  WHERE cp.utente_id=p_attore AND cp.relazione='titolare' ORDER BY p.id LIMIT 1),u.email)
 INTO v_autore FROM auth.users u WHERE u.id=p_attore;
 UPDATE public.registro_operazioni SET utente_id=p_attore,autore=v_autore
 WHERE tabella='documenti' AND operazione='INSERT' AND record_id=v_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Tracciamento documento non disponibile'; END IF;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.riserva_documento_verificato_p0(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.riserva_documento_verificato_p0(uuid,jsonb) TO service_role;
REVOKE INSERT,UPDATE,TRUNCATE ON public.documenti FROM anon,authenticated;
GRANT UPDATE(nome,categoria) ON public.documenti TO authenticated;
-- Existing files remain readable under existing RLS; existing admin deletion remains unchanged.
CREATE POLICY documenti_upload_server_p0 ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated,anon
 WITH CHECK(bucket_id<>'sesto-documenti');

COMMIT;
