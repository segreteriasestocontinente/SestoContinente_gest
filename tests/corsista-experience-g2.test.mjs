import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
function load(path,dependencies={}){const js=ts.transpileModule(read(path),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;const exports={};new Function('exports','require',js)(exports,id=>dependencies[id]??require(id));return exports;}
test('G2 calendar export: UTC, inclusive all-day period, cancellation, escaping and UTF-8 line folds',()=>{
 const {personalCalendarICS}=load('lib/personal-ics.ts');
 const data=personalCalendarICS([{id:'l',kind:'lesson',title:'Lezione, acqua;\n'+('è'.repeat(60)),start:'2026-12-10T12:00:00+01:00',end:'2026-12-10T13:00:00+01:00',location:'Piscina; A',cancelled:true},{id:'e',kind:'event',title:'Evento',start:'2026-12-31',end:'2027-01-01',location:'',cancelled:false}],new Date('2026-12-01T00:00:00Z'));
 assert.match(data,/DTSTART:20261210T110000Z/);assert.match(data,/DTEND:20261210T120000Z/);assert.match(data,/DTEND;VALUE=DATE:20270102/);assert.match(data,/STATUS:CANCELLED/);assert.match(data,/SUMMARY:Lezione\\, acqua\\;\\n/);assert.ok(data.split('\r\n').every(l=>Buffer.byteLength(l,'utf8')<=75));assert.ok(data.endsWith('END:VCALENDAR\r\n'));
});
test('G2 uses session-owned links, authoritative attendance and private calendar export',()=>{
 const agenda=read('lib/personal-agenda.ts'),detail=read('app/area-personale/corsi/[id]/page.tsx'),exporter=read('app/area-personale/calendario/esporta/route.ts');
 assert.match(agenda,/eq\('utente_id',user.id\)/);assert.match(agenda,/reservationState\(x.esito\).state==='idonea'/);assert.match(agenda,/in\('stato',\['approvata','annullata'\]\)/);assert.match(agenda,/r\.stato==='annullata'&&e\.stato==='annullato'/);assert.match(agenda,/ids.includes\(x.persona_id\)/);assert.match(detail,/!ids.includes\(enrollment.persona_id\)/);assert.match(detail,/readDidactic\?\[e.edizione_id\]:\[\]/);assert.match(exporter,/private, no-store/);assert.match(exporter,/if\(result.error\)/);
 for(const src of [agenda,detail,exporter])assert.doesNotMatch(src,/createAuthAdmin|service_role|nota_didattica|\.insert\(|\.update\(|\.delete\(/);
});
test('G2 selected family is checked before fetching personal forms or wallet data',()=>{
 const p=read('app/area-personale/profilo/page.tsx'),h=read('app/area-personale/page.tsx');assert.match(p,/ids.includes\(persona\)/);assert.match(p,/selectedPeople.map/);assert.match(p,/in\('persona_id',selectedIds\)/);assert.match(h,/linkedIds.filter\(id=>id===params.persona\)/);assert.match(p,/Email di accesso/);assert.match(p,/Email di contatto/);assert.match(p,/action=\{updateEmergencyContact\}/);assert.match(p,/action=\{saveExternalPatent\}/);
});
