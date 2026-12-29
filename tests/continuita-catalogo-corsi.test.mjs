import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const js=ts.transpileModule(read('lib/course-ui.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const api={};new Function('exports',js)(api);
const availability=api.personalEnrollmentAvailability;
const base={unavailable:false,isDirector:false,isInstructor:false,hasEligibleMembership:true};
test('CONT-002: same permissions for every combination, including existing historic enrollment',()=>{
 for(const unavailable of [true,false])for(const isDirector of [true,false])for(const isInstructor of [true,false])for(const hasEligibleMembership of [true,false])for(const existingState of [undefined,'in_attesa','iscritto','concluso','ritirato','respinto','unknown','constructor']){
  const actual=availability({unavailable,isDirector,isInstructor,hasEligibleMembership,existingState});
  assert.equal(actual.allowed,!unavailable&&!isDirector&&!isInstructor&&hasEligibleMembership&&existingState===undefined);
  assert.equal(Boolean(actual.message),!actual.allowed);
 }
});
test('CONT-002: each cause has distinct and actionable explanation',()=>{
 const pending=availability({...base,existingState:'in_attesa'});
 assert.match(pending.message,/attesa di approvazione/);assert.equal(pending.destination,'iscrizioni');
 for(const state of ['ritirato','respinto']){const result=availability({...base,existingState:state});assert.match(result.message,/segreteria/);assert.equal(result.destination,'iscrizioni');}
 const director=availability({...base,isDirector:true});assert.equal(director.allowed,false);assert.match(director.message,/istruttore responsabile non può essere allievo/);
 assert.match(availability({...base,isInstructor:true}).message,/deroga/);
 assert.equal(availability({...base,hasEligibleMembership:false}).destination,'tessere');
 const unknown=availability({...base,unavailable:true,existingState:'iscritto'});assert.match(unknown.message,/non verificabili/);assert.equal(unknown.destination,undefined);
 assert.match(availability({...base,existingState:'constructor'}).message,/già registrata/);
});
test('CONT-002: personal catalog shares predicate and renders contextual reasons even for mixed family profiles',()=>{
 const source=read('app/area-personale/corsi/page.tsx');
 assert.match(source,/people\?\.filter\(p=>availabilityFor\(p,season,edition\)\.allowed\)/);
 assert.match(source,/people\.map\(p=>\{const availability=availabilityFor/);
 assert.match(source,/availability\.allowed\?null/);
 assert.match(source,/href="\/area-personale\/corsi\?tab=iscrizioni"/);
 assert.match(source,/href="\/area-personale\?tab=tessere"/);
 assert.match(source,/action=\{askForCourse\}/);
});
