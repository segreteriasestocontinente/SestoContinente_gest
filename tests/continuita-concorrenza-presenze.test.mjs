import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('CONT-013 guarded writes in the three attendance editors',()=>{
 const staff=read('app/gestionale/corsi/actions.ts'),instructor=read('app/istruttore/actions.ts'),advanced=read('app/module-actions.ts'),sql=read('docs/release/CONT013_PRESENZE_CAS_CANDIDATE.sql');
 assert.match(staff,/attesa.presente!==\(value==='si'\)/);
 assert.match(staff,/rpc\('salva_presenze_confrontate'/);
 assert.match(instructor,/rpc\('salva_presenze_confrontate'/);
 assert.match(advanced,/parseAttendanceSnapshot\(raw\)/);
 assert.match(advanced,/update\.eq\('lezione_id',identity\.lezione_id\)/);
 assert.match(sql,/SECURITY INVOKER/);assert.match(sql,/presente IS NOT DISTINCT FROM v_expected/);
 assert.match(sql,/ON CONFLICT\(lezione_id,persona_id\) DO NOTHING/);
 assert.match(sql,/ERRCODE='P3810'/);
});
