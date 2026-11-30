import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const js=ts.transpileModule(read('lib/tesseramenti-validita.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const api={};new Function('exports',js)(api);
const today='2026-11-30',base={stato:'attiva',emessa_il:'2026-11-01',scade_il:'2027-05-01',numero_tessera:'QA123',numero_obbligatorio_snapshot:true};
test('CONT-004: valid cards match register effective state and optional number policy',()=>{
 for(const [delta,expected] of [[{},true],[{emessa_il:null},false],[{emessa_il:'2026-12-01'},false],[{numero_tessera:null},false],[{numero_tessera:'   '},false],[{numero_tessera:null,numero_obbligatorio_snapshot:false},true],[{numero_tessera:null,numero_obbligatorio_snapshot:undefined},false],[{scade_il:today},true],[{scade_il:'2026-11-29'},false],[{stato:'sospesa'},false],[{stato:'da_emettere'},false],[{scade_il:null},false]]){
  assert.equal(api.tesseraValida({...base,...delta},today),expected,JSON.stringify(delta));
 }
});
test('CONT-004: course roster and selector share validity, exact adhesion link and existing authority',()=>{
 const s=read('app/gestionale/corsi/[id]/page.tsx');
 assert.match(s,/numero_tessera,numero_obbligatorio_snapshot,adesioni!inner/);
 assert.match(s,/\.filter\(c=>tesseraValida\(c,today\)\)/);
 assert.match(s,/hasValidCard:Boolean\(membership&&validCard.has\(membership.id\)\)/);
 assert.match(s,/gest_soci_iscrivibili/);
 assert.match(s,/\/gestionale\/moduli\/tesseramenti\?persona=.+?&adesione='\+membership.id/);
 assert.match(read('app/gestionale/moduli/tesseramenti/page.tsx'),/targetSeason=x.data.stagione_id/);
});
test('CONT-005: cancellation is distinct from historical enrollment state in personal screens',()=>{
 for(const p of ['app/area-personale/corsi/page.tsx','app/area-personale/page.tsx']){
  const s=read(p);assert.match(s,/stato==='annullato'&&<p><StatusBadge tone="danger">Corso annullato/);
  assert.match(s,/statusTone\([ir]\.stato\)/);
 }
});
