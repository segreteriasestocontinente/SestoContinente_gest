import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('CONT-016 event editing supplies original fields and rejects stale state atomically',()=>{
 const ui=read('components/EventEditor.tsx'),action=read('app/area-soci/actions.ts'),sql=read('docs/release/CONT016_EVENTI_CAS_CANDIDATE.sql');
 assert.match(ui,/snapshot_evento.*JSON.stringify\(eventEditSnapshot\(event\)\)/);
 assert.match(action,/id\?await supabase.rpc\('area_soci_salva_evento_cas'/);
 assert.match(action,/P3810/);
 assert.match(sql,/FOR UPDATE/);
 assert.match(sql,/p_atteso IS DISTINCT FROM v_snapshot/);
 assert.match(sql,/RETURN public.area_soci_salva_evento\(/);
 assert.match(sql,/REVOKE ALL.*FROM PUBLIC,anon,authenticated/);
 assert.match(sql,/GRANT EXECUTE.*TO authenticated/);
});
