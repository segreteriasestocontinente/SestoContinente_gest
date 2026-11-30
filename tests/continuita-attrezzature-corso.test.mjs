import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('CONT-009: cancelled courses remain filterable but cannot be chosen for new deliveries',()=>{
 const s=read('app/gestionale/moduli/consegne/page.tsx');
 assert.match(s,/courses=\{deliveryEditions\}/);
 assert.match(s,/options=\{editions\}/);
 assert.match(s,/Da restituire · corso annullato/);
 assert.match(s,/!l.restituita_il&&<Drawer title="Registra restituzione"/);
 const a=read('app/module-actions.ts');assert.match(a,/edition.stato==='annullato'/);assert.match(a,/P3803/);
 const sql=read('docs/release/CONT003B_CONT006_CANDIDATE.sql');
 assert.match(sql,/aaa_cont009_guard_delivery BEFORE INSERT ON public.assegnazioni_attrezzature/);
 assert.match(sql,/aab_cont003_guard_enrollment BEFORE INSERT OR UPDATE/);
 assert.doesNotMatch(sql,/AS \$\n/);
});
