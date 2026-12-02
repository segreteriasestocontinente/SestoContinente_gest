-- ERR-001A candidate. Apply only in an isolated replay, or after explicit release approval.
-- No data movement, backfill, public bucket or new file permission.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=public,pg_catalog;
DO $guard$
DECLARE actual text;
BEGIN
 SELECT regexp_replace(btrim(pg_get_viewdef('public.gest_elenco_documenti'::regclass,true)), '[[:space:]]+', ' ', 'g') INTO actual;
 IF actual IS DISTINCT FROM 'SELECT t.id, t.nome, t.categoria, t.ambito, t.visibilita, t.utente_id, t.persona_id, t.edizione_id, t.percorso_storage, t.mime, t.dimensione_bytes, t.caricato_da, t.caricato_il, t.scadenza_conservazione, t.programma_versione_id, p.cognome AS sort_cognome, p.nome AS sort_nome FROM documenti t LEFT JOIN persone p ON p.id = t.persona_id;' THEN
  RAISE EXCEPTION 'Vista archivio concorrente: riconciliare prima di modificare';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.gest_elenco_documenti'::regclass AND 'security_invoker=true'=ANY(reloptions)) THEN RAISE EXCEPTION 'Vista archivio non invoker'; END IF;
 SELECT regexp_replace(btrim(prosrc,E' \r\n\t'),'[[:space:]]+',' ','g') INTO actual FROM pg_proc WHERE oid='sesto_internal.documento_sanitario(uuid)'::regprocedure;
 IF actual IS DISTINCT FROM 'select exists(select 1 from public.documenti d where d.id=p_id and d.categoria=''Certificato medico'') or exists(select 1 from public.certificati_medici c where c.documento_id=p_id)' THEN RAISE EXCEPTION 'Classificazione concorrente: stop'; END IF;
 SELECT regexp_replace(btrim(prosrc,E' \r\n\t'),'[[:space:]]+',' ','g') INTO actual FROM pg_proc WHERE oid='public.allievi_del_mio_corso()'::regprocedure;
 IF actual IS DISTINCT FROM 'SELECT DISTINCT i.edizione_id,p.id,p.nome,p.cognome,p.email,p.telefono, coalesce((SELECT c.stato_certificato=''valido'' FROM public.stato_certificati c WHERE c.persona_id=p.id ORDER BY (c.documento_id IS NOT NULL) DESC,c.creato_il DESC,c.id DESC LIMIT 1),false) FROM public.iscrizioni_corsi i JOIN public.persone p ON p.id=i.persona_id WHERE i.stato IN (''iscritto'',''concluso'') AND public.is_instructor() AND public.insegna_edizione(i.edizione_id);' THEN RAISE EXCEPTION 'Funzione allievi concorrente: stop'; END IF;
END $guard$;
-- Keep OID, owner and existing ACL. Only category, actual linked record and
-- reserved medical folder are authoritative; never infer from file names.
CREATE OR REPLACE FUNCTION sesto_internal.documento_sanitario(p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM public.documenti d WHERE d.id=p_id AND
 (lower(btrim(d.categoria))='certificato medico' OR split_part(d.percorso_storage,'/',2)='certificati'))
 OR EXISTS(SELECT 1 FROM public.certificati_medici c WHERE c.documento_id=p_id)
$f$;
CREATE OR REPLACE VIEW public.gest_elenco_documenti WITH (security_invoker=true) AS
 SELECT t.id,t.nome,t.categoria,t.ambito,t.visibilita,t.utente_id,t.persona_id,t.edizione_id,t.percorso_storage,t.mime,
 t.dimensione_bytes,t.caricato_da,t.caricato_il,t.scadenza_conservazione,t.programma_versione_id,p.cognome AS sort_cognome,p.nome AS sort_nome
 FROM public.documenti t LEFT JOIN public.persone p ON p.id=t.persona_id
 WHERE NOT sesto_internal.documento_sanitario(t.id) AND NOT sesto_internal.percorso_sanitario(t.percorso_storage);
-- Generic direct authenticated mutations cannot change/delete medical files.
-- Existing dedicated reserve/finalize and recovery functions retain their exact privileges.
CREATE POLICY err001a_no_medical_update ON public.documenti AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(NOT sesto_internal.documento_sanitario(id) AND NOT sesto_internal.percorso_sanitario(percorso_storage))
 WITH CHECK(lower(btrim(categoria))<>'certificato medico' AND NOT sesto_internal.documento_sanitario(id) AND NOT sesto_internal.percorso_sanitario(percorso_storage));
CREATE POLICY err001a_no_medical_delete ON public.documenti AS RESTRICTIVE FOR DELETE TO authenticated
 USING(NOT sesto_internal.documento_sanitario(id) AND NOT sesto_internal.percorso_sanitario(percorso_storage));
CREATE POLICY err001a_no_direct_medical_insert ON public.documenti AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(lower(btrim(categoria))<>'certificato medico' AND split_part(percorso_storage,'/',2) NOT IN ('certificati','transito') AND NOT sesto_internal.percorso_sanitario(percorso_storage));
-- Minimal projection for current course competence. Course preparation is allowed,
-- but completed/cancelled or elapsed courses and ended enrollments reveal no medical data.
CREATE FUNCTION sesto_internal.certificati_istruttore(p_edizione uuid)
RETURNS TABLE(edizione_id uuid,persona_id uuid,nome text,cognome text,certificato_valido boolean,scade_il date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT DISTINCT i.edizione_id,p.id,p.nome,p.cognome,coalesce(c.stato_certificato='valido',false),
 CASE WHEN c.documento_id IS NOT NULL THEN c.scade_il END
 FROM public.iscrizioni_corsi i JOIN public.persone p ON p.id=i.persona_id JOIN public.edizioni_corsi e ON e.id=i.edizione_id
 LEFT JOIN LATERAL (SELECT c.stato_certificato,c.documento_id,c.scade_il FROM public.stato_certificati c WHERE c.persona_id=p.id ORDER BY (c.documento_id IS NOT NULL) DESC,c.creato_il DESC,c.id DESC LIMIT 1) c ON true
 WHERE auth.uid() IS NOT NULL AND public.is_instructor() AND public.insegna_edizione(p_edizione)
 AND i.edizione_id=p_edizione AND i.stato='iscritto'
 AND e.stato IN ('programmato','attivo') AND e.fine>=(now() AT TIME ZONE 'Europe/Rome')::date
$f$;
REVOKE ALL ON FUNCTION sesto_internal.certificati_istruttore(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION sesto_internal.certificati_istruttore(uuid) TO authenticated;
CREATE FUNCTION public.certificati_del_mio_corso(p_edizione uuid)
RETURNS TABLE(edizione_id uuid,persona_id uuid,nome text,cognome text,certificato_valido boolean,scade_il date)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 SELECT * FROM sesto_internal.certificati_istruttore(p_edizione)
$f$;
REVOKE ALL ON FUNCTION public.certificati_del_mio_corso(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.certificati_del_mio_corso(uuid) TO authenticated;
-- Preserve the existing historical roster, but mask its old medical flag outside
-- the same live scope. Return shape and existing permissions remain unchanged.
CREATE OR REPLACE FUNCTION public.allievi_del_mio_corso()
RETURNS TABLE(edizione_id uuid,persona_id uuid,nome text,cognome text,email text,telefono text,certificato_valido boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT DISTINCT i.edizione_id,p.id,p.nome,p.cognome,p.email,p.telefono,
 CASE WHEN i.stato='iscritto' AND e.stato IN ('programmato','attivo') AND e.fine>=(now() AT TIME ZONE 'Europe/Rome')::date
 THEN coalesce((SELECT c.stato_certificato='valido' FROM public.stato_certificati c
 WHERE c.persona_id=p.id ORDER BY (c.documento_id IS NOT NULL) DESC,c.creato_il DESC,c.id DESC LIMIT 1),false)
 ELSE NULL::boolean END
 FROM public.iscrizioni_corsi i JOIN public.persone p ON p.id=i.persona_id JOIN public.edizioni_corsi e ON e.id=i.edizione_id
 WHERE i.stato IN ('iscritto','concluso') AND public.is_instructor() AND public.insegna_edizione(i.edizione_id);
$f$;
NOTIFY pgrst,'reload schema';
COMMIT;
