import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('CONT-003b guided cancellation preview, checkbox and fail closed',()=>{
 const p=read('app/gestionale/corsi/[id]/page.tsx'),a=read('app/gestionale/corsi/actions.ts'),g=read('app/module-actions.ts'),sql=read('docs/release/CONT003B_CONT006_CANDIDATE.sql');
 assert.match(p,/rpc\('anteprima_annullamento_corso'/);
 assert.match(p,/action=\{cancelEditionGuided\}/);
 assert.match(p,/name="conferma" required/);
 assert.match(p,/preview.conflitti>0/);
 assert.match(a,/rpc\('annulla_corso_guidato'/);
 assert.match(a,/P3804/);
 assert.match(a,/\.eq\('stato',expectedState\)/);
 assert.match(a,/update\.eq\('direttore_id',expected\)/);
 assert.match(a,/stato==='annullato'&&expectedState!=='annullato'/);
 assert.match(g,/key==='edizioni'&&changes.stato==='annullato'/);
 assert.match(sql,/p_token IS DISTINCT FROM v_preview->>'token'/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION public.anteprima_annullamento_corso/);
});
