import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
function load(path,dependencies={}){
 const js=ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const exports={};new Function('exports','require',js)(exports,id=>dependencies[id]??require(id));return exports;
}
const h=load('lib/course-reservation.ts',{'./course-tools':load('lib/course-tools.ts')});
const rules={issuerId:'fipsas-id',minimumAge:14,medicalRequired:true,acceptedPatents:['ARA 1'],verified:true};
const card={ente_id:'fipsas-id',stato:'attiva',emessa_il:'2026-11-01',scade_il:'2027-03-31',numero_tessera:'F123',numero_obbligatorio_snapshot:true};
const cert={id:'a',documento_id:'file',esito_verifica:'valido',idoneita_verificata:true,rilasciato_il:'2026-11-01',scade_il:'2027-03-31',creato_il:'2026-11-01T10:00:00Z'};
const patent={titolo:'ARA 1',origine:'esterno',stato_verifica:'verificato',ottenuto_il:'2026-09-10',scade_il:null};
const base={today:'2026-11-30',courseStart:'2027-02-01',courseEnd:'2027-03-01',courseState:'programmato',administrativeState:'in_attesa',membership:'attiva',birthDate:'1999-01-01',cards:[card],medical:[cert],patents:[patent],privacyVerified:true,guardianAuthorizationVerified:false,lateEntryApproved:false,rules};
const evaluate=overrides=>h.evaluateCourseReservation({...base,...overrides});
test('Regolarizzazione: soltanto prove effettive e configurate',()=>{
 assert.equal(evaluate({}).canActivate,true);
 for(const [overrides,block] of [[{rules:null},'regole_non_configurate'],[{rules:{...rules,verified:false}},'regole_non_configurate'],[{readError:true},'dati_non_verificabili'],[{membership:'da_perfezionare'},'adesione'],[{cards:[]},'tesseramento'],[{privacyVerified:false},'privacy'],[{birthDate:null},'eta_non_verificata'],[{courseState:'annullato'},'corso_non_operativo']]){
  const result=evaluate(overrides);assert.equal(result.canActivate,false);assert.ok(result.blocks.includes(block));
 }
});
test('Tessere: ente, numero, scadenza, sospensione, rinnovo, decorrenza futura',()=>{
 for(const bad of [{ente_id:'altro'},{stato:'da_emettere'},{stato:'sospesa'},{stato:'scaduta'},{scade_il:'2027-01-31'},{emessa_il:'2026-12-01'},{emessa_il:null},{numero_tessera:' '}])assert.ok(evaluate({cards:[{...card,...bad}]}).blocks.includes('tesseramento'));
 assert.equal(evaluate({cards:[{...card,numero_tessera:null,numero_obbligatorio_snapshot:false}]}).canActivate,true);
 assert.equal(evaluate({cards:[{...card,scade_il:'2027-01-31'},card]}).canActivate,true);
 assert.equal(evaluate({cards:[{...card,scade_il:'2027-02-01'}]}).canActivate,true);
 assert.equal(evaluate({cards:[{...card,scade_il:'2027-02-01'}]}).warnings.length,1);
});
test('Sanità e brevetti: documento effettivo, esito negativo più recente, equipollenza verificata',()=>{
 for(const invalid of [{esito_verifica:'in_attesa'},{idoneita_verificata:false},{documento_id:null},{scade_il:'2027-01-31'},{rilasciato_il:'2026-12-01'}])assert.ok(evaluate({medical:[{...cert,...invalid}]}).blocks.includes('certificato_medico'));
 assert.ok(evaluate({medical:[cert,{...cert,id:'b',creato_il:'2026-11-29T11:00:00Z',esito_verifica:'non_valido'}]}).blocks.includes('certificato_medico'));
 assert.equal(evaluate({medical:[],rules:{...rules,medicalRequired:false}}).canActivate,true);
 for(const invalid of [{stato_verifica:'in_attesa'},{titolo:'non equipollente'},{scade_il:'2027-01-31'},{ottenuto_il:'2026-12-01'}])assert.ok(evaluate({patents:[{...patent,...invalid}]}).blocks.includes('brevetto_propedeutico'));
 assert.equal(evaluate({patents:[],rules:{...rules,acceptedPatents:[]}}).canActivate,true);
});
test('Minori, ingresso tardivo, sospensione e storico',()=>{
 assert.ok(evaluate({birthDate:'2014-02-02',guardianAuthorizationVerified:true}).blocks.includes('eta_minima'));
 assert.ok(evaluate({birthDate:'2010-02-02'}).blocks.includes('tutore'));
 assert.equal(evaluate({birthDate:'2010-02-02',guardianAuthorizationVerified:true}).canActivate,true);
 assert.ok(evaluate({today:'2027-02-01'}).blocks.includes('ingresso_tardivo'));
 assert.equal(evaluate({today:'2027-02-01',lateEntryApproved:true}).canActivate,true);
 assert.ok(evaluate({firstLessonDay:'2026-11-30'}).blocks.includes('ingresso_tardivo'));
 const active={activated:true,administrativeState:'iscritto',today:'2027-02-10'};
 assert.equal(evaluate(active).canAttend,true);
 assert.equal(evaluate({...active,cards:[{...card,scade_il:'2027-02-09'}]}).status,'sospesa');
 assert.equal(evaluate({...active,cards:[{...card,scade_il:'2027-02-09'},card]}).canAttend,true);
 for(const state of ['ritirato','respinto','concluso']){const result=evaluate({...active,administrativeState:state});assert.equal(result.status,'storica');assert.equal(result.canAttend,false);assert.equal(result.canActivate,false);}
});
test('Promemoria con soglia stabile e chiave idempotente legata alla data di inizio',()=>{
 assert.deepEqual([31,30,8,7,2,1,0,-1].map(h.reservationReminderThreshold),[null,30,30,7,7,1,1,null]);
 assert.notEqual(h.reservationReminderKey('x','2027-02-01',7),h.reservationReminderKey('x','2027-02-02',7));
});
