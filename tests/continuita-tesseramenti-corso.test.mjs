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
test('CONT-004: elenco allievi, validità FIPSAS, adesione della stessa persona e stagione e autorizzazioni',()=>{
 const ui=read('app/gestionale/corsi/[id]/page.tsx');
 const sql=read('supabase/migrations/20261215161000_stati_fipsas_elenco_allievi.sql');
 assert.match(ui,/rpc\('stati_allievi_iscrizione',\{p_edizione:id\}\)/);
 assert.ok(ui.includes('<FipsasStatus status={association?.stato_fipsas}/>'));
 assert.ok(ui.includes('<CourseFipsasForm course={id} row={association}/>'));
 for(const expected of [
  'a.persona_id=p.id and a.stagione_id=e.stagione_id',
  't.adesione_id=a.id and t.ente_id=f.id',
  "lower(btrim(f.nome)) in ('fipsas','federazione italiana pesca sportiva e attività subacquee')",
  "t.stato='sospesa' then 'sospesa'",
  "t.scade_il<(now() at time zone 'Europe/Rome')::date then 'scaduta'",
  "t.stato='attiva' and t.emessa_il<=(now() at time zone 'Europe/Rome')::date and nullif(btrim(t.numero_tessera),'') is not null then 'valida'",
  'case when public.is_staff() then t.numero_tessera end',
  'public.is_staff() or (public.is_instructor() and public.insegna_edizione(p_edizione))'
 ])assert.ok(sql.includes(expected),expected);
 const action=read('app/istruttore/corsi/actions.ts').split('export async function saveCourseFipsas(')[1].split('export async function')[0];
 assert.match(action,/await requireStaff\(\)[\s\S]*rpc\('salva_fipsas_allievo'/);
 assert.match(read('app/gestionale/moduli/tesseramenti/page.tsx'),/targetSeason=x.data.stagione_id/);
 assert.ok(read('lib/course-reservation.ts').includes('card.numero_obbligatorio_snapshot===false||Boolean(card.numero_tessera?.trim())'));
});
test('CONT-005: cancellation is distinct from historical enrollment state in personal screens',()=>{
 for(const p of ['app/area-personale/corsi/page.tsx','app/area-personale/page.tsx']){
  const s=read(p);assert.match(s,/stato==='annullato'&&<p><StatusBadge tone="danger">Corso annullato/);
  assert.match(s,/statusTone\([ir]\.stato\)/);
 }
});
