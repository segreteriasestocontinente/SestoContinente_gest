import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const js=ts.transpileModule(read('lib/course-ui.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const api={};new Function('exports',js)(api);
test('CONT-003a: cancelled course permits cancellation only, not rescheduling',()=>{
 for(const failed of [false,true])for(const attendances of [null,0,1,2])for(const cancelled of [false,true])for(const editionState of ['programmato','attivo','concluso','annullato',null,undefined,'unknown']){
  const safe=!failed&&attendances===0&&!cancelled,active=['programmato','attivo'].includes(editionState);
  assert.deepEqual(api.lessonManagementAvailability({failed,attendances,cancelled,editionState}),{canEdit:safe&&active,canCancel:safe&&(active||editionState==='annullato')});
 }
});
test('CONT-003a: dedicated cancellation retains confirmation and existing transactional RPC',()=>{
 const detail=read('app/gestionale/calendario-visivo/[id]/page.tsx');
 assert.match(detail,/canEdit&&<Drawer title="Modifica lezione e prenotazioni"/);
 assert.match(detail,/canCancel&&<section[^\n]*Annullamento lezione/);
 assert.match(detail,/action=\{cancelLesson\}/);assert.match(detail,/name="conferma" required/);
 const actions=read('app/gestionale/calendario-visivo/actions.ts');
 assert.match(actions,/rpc\('annulla_lezione_guidata'/);
 assert.match(actions,/form.get\('conferma'\)!=='on'/);
});
test('CONT-003a: staff recovery link and cancelled course state visible across connected sections',()=>{
 const course=read('app/gestionale/corsi/[id]/page.tsx');
 assert.match(course,/Lezioni future da annullare/);
 assert.match(course,/Apri le lezioni e completa gli annullamenti/);
 for(const p of ['app/area-personale/corsi/page.tsx','app/istruttore/page.tsx'])assert.match(read(p),/Corso annullato: lezione da verificare/);
 assert.match(read('app/gestionale/calendario-visivo/page.tsx'),/Corso annullato · lezione da verificare/);
});
