-- QA ONLY. Current production catalog fingerprints acquired in read-only
-- mode after applied migration 20261201182108 (cda_v14_beta_2aff83e).
-- Compare the replayed baseline, never repair differences here.
DO $qa$
DECLARE x record;
BEGIN
 FOR x IN SELECT * FROM (VALUES
 ('public.collega_anagrafica_e_approva(uuid,uuid,boolean,text)','cf4fef1662ac34ac571fb015d3e7a344797534e29973ebe41c38adb6bfef9b15'),
 ('public.finalizza_verbale_cda(uuid,text)','bbc3668763257631f74bdcae96df7deb372826c05c0640e190a263fde8fe3dbe'),
 ('public.prepara_verbale_cda(uuid,uuid[])','19ead7dde74b2626dd2399ef9e01fee6f90c3c68a30e4bf1f4947f3b19cd1e7e'),
 ('public.sostituisci_verbale(uuid,text,uuid)','02d5b541186a1cb58f6272307741b9fcb305de7e0c61c90eb52ab8593a21e74e'),
 ('public.valuta_domanda(uuid,text,text,text,boolean)','536995ab510f334a1c7525495c5df3b2f2ed2fe136002cc259af5ec730ac3923'),
 ('public.cda_beta(text,jsonb)','fd99c24a381cb6217c49be7a00b7e7765c437ab2b7990f94fba3eb49164888e6'),
 ('public.cda_beta_documenti(text,jsonb)','3c4a5a9198333c808af1ad77a421e9b12e88d66b0ebdd7afd84cf0cff0c713d4'),
 ('public.genera_avvisi_cda_beta()','0f3f17f307a572be7f4172db411443e5b2adc1895cd0092d2317e04d6f6b2876')
 ) AS t(signature,expected) LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature) AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=x.expected) THEN
   RAISE EXCEPTION 'Replayed CdA baseline does not match live function fingerprint: %',x.signature;
  END IF;
  RAISE NOTICE 'PASS G4 baseline current production SHA256 %',x.signature;
 END LOOP;
END $qa$;
