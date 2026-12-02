-- QA ONLY. Run exclusively on the isolated local database, before applying
-- unchanged CdA release bundles. This is not a production migration.
-- Three historical function bodies in the live pre-CdA database had CRLF,
-- canonical local sources use LF. The original, unchanged preflight SHA256
-- is the authority: only an EXACT match can permit local formatting repair.
BEGIN;
DO $qa$
DECLARE x record; d text; b text; restored text; old_acl aclitem[]; old_owner oid;
BEGIN
 FOR x IN SELECT * FROM (VALUES
 ('public.collega_anagrafica_e_approva(uuid,uuid,boolean,text)','acd12d5855c059050c16805d8f1de6c1e6b1e1014184f971c8e7c65a700135fe',false),
 ('public.finalizza_verbale_cda(uuid,text)','1018f06a2139c93a0ba9bfba350ee70bfaec4309b6833cc3646a9441481cbf4c',true),
 ('public.prepara_verbale_cda(uuid,uuid[])','ee1356101e99e78250c8cf5b4a5d696e6f0511c6a9b14b892f200b8ac7bb168d',true),
 ('public.sostituisci_verbale(uuid,text,uuid)','9555528048a94f4fb8750da423c0213dc4c6470e7179bd63371f288492bd4557',true),
 ('public.valuta_domanda(uuid,text,text,text,boolean)','07d324b87d01fa38f7db1d7a163a26464024aa906fb0fec5682741d64b7479fc',false)
 ) AS t(signature,expected,restore_crlf) LOOP
  SELECT pg_get_functiondef(p.oid),p.proacl,p.proowner INTO STRICT d,old_acl,old_owner FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature);
  IF encode(sha256(convert_to(d,'UTF8')),'hex')=x.expected THEN
   RAISE NOTICE 'PASS G4 baseline original SHA256 %',x.signature;
   CONTINUE;
  END IF;
  IF NOT x.restore_crlf THEN RAISE EXCEPTION 'Unresolved baseline drift: %',x.signature; END IF;
  IF length(d)-length(replace(d,'$function$',''))<>2*length('$function$') THEN RAISE EXCEPTION 'Unexpected function format: %',x.signature; END IF;
  b:=split_part(d,'$function$',2);
  restored:=split_part(d,'$function$',1)||'$function$'||replace(replace(b,E'\r\n',E'\n'),E'\n',E'\r\n')||'$function$'||split_part(d,'$function$',3);
  IF replace(restored,E'\r\n',E'\n') IS DISTINCT FROM replace(d,E'\r\n',E'\n') OR encode(sha256(convert_to(restored,'UTF8')),'hex') IS DISTINCT FROM x.expected THEN
   RAISE EXCEPTION 'Baseline is not a proven CRLF-only difference: %',x.signature;
  END IF;
  EXECUTE restored;
  IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature) AND p.proacl IS NOT DISTINCT FROM old_acl AND p.proowner=old_owner AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=x.expected) THEN
   RAISE EXCEPTION 'Restored function/ACL/owner failed exact comparison: %',x.signature;
  END IF;
  RAISE NOTICE 'PASS G4 baseline restored exact original SHA256, ACL and owner %',x.signature;
 END LOOP;
END $qa$;
COMMIT;
