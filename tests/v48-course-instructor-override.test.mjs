import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const read=p=>readFileSync(p,'utf8');
const js=ts.transpileModule(read('lib/course-ui.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const api={};new Function('exports',js)(api);
const {canListCourseStudent:canList}=api;
test('istruttori esclusi di default; deroga non supera incompatibilità della stessa edizione',()=>{
 assert.equal(canList({}),true);
 assert.equal(canList({isInstructor:true}),false);
 assert.equal(canList({isInstructor:true},true),true);
 for(const incompatibility of [{isDirector:true},{assignedToEdition:true},{alreadyEnrolled:true}]){
  assert.equal(canList(incompatibility),false);
  assert.equal(canList({...incompatibility,isInstructor:true},true),false);
 }
});
test('selettori condividono regola e motivazione',()=>{
 for(const path of ['components/CourseStudentPicker.tsx','components/EligibleEnrollmentSelect.tsx']){
  const s=read(path);
  assert.match(s,/canListCourseStudent\(/);
  assert.match(s,/name="deroga_istruttore"/);
  assert.match(s,/name="deroga_motivo"/);
  assert.match(s,/useState\(false\)/);
 }
});
test('riepilogo staff da assegnazioni reali',()=>{
 const list=read('app/gestionale/corsi/page.tsx'),detail=read('app/gestionale/corsi/[id]/page.tsx');
 assert.match(list,/gest_elenco_assegnazioni_istruttori/);
 assert.match(list,/find\(a=>a.edizione_id===e.id&&a.ruolo==='responsabile'\)/);assert.match(list,/responsibleName\(e\)/);
 assert.match(list,/staffNames\(e.id,'aiuto'\)/);
 assert.match(detail,/Staff didattico/);
 assert.match(detail,/derogheByEnrollment/);
 assert.match(detail,/authorizeInstructorEnrollment/);
});
test('migrazione: audit, RLS, RPC e vincoli reciproci',()=>{
 const sql=read('supabase/migrations/20261126213000_deroga_istruttori_corsi.sql');
 assert.match(sql,/enable row level security/i);
 assert.match(sql,/grant insert \(iscrizione_id,motivo\)/i);
 assert.match(sql,/deferrable initially deferred/i);
 assert.match(sql,/verifica_deroga_allievo_trigger/);
 assert.match(sql,/verifica_istruttore_non_allievo_trigger/);
 assert.match(sql,/security invoker/i);
 assert.match(sql,/P3520/);assert.match(sql,/P3521/);
 const courses=read('app/gestionale/corsi/actions.ts');
 assert.ok(courses.includes("rpc('iscrivi_ordinaria_verificata'"));assert.ok(courses.includes("rpc('iscrivi_con_riserva_istruttore'"));
 const verified=read('docs/release/COURSE_RESERVATION_PHASE2_CANDIDATE.sql').split('CREATE FUNCTION public.iscrivi_ordinaria_verificata(')[1].split('END;')[0];
 assert.match(verified,/public.is_staff.*42501/);assert.match(verified,/length.*NOT BETWEEN 5 AND 500.*P3521/);assert.match(verified,/INSERT INTO public.deroghe_iscrizioni_corsi/);
 for(const path of ['app/istruttore/corsi/actions.ts','app/module-actions.ts'])assert.match(read(path),/rpc\('assegna_allievo_didattica',[^}]*p_motivo:/);
 const assign=read('supabase/migrations/20261215140000_flusso_iscrizioni.sql').split('create function public.assegna_allievo_didattica(')[1].split('end $$;')[0];
 assert.match(assign,/e.direttore_id is distinct from v_persona/);assert.match(assign,/assegnazioni_istruttori.*a.persona_id=v_persona/);
 assert.match(assign,/not public.is_staff.*not between 5 and 500[\s\S]*P3521/);
 assert.match(assign,/insert into public.deroghe_iscrizioni_corsi/);
 assert.match(read('app/area-personale/actions.ts'),/P3521/);
});
