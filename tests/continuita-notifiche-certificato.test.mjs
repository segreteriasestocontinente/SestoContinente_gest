import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const load=p=>{const exp={};new Function('exports',ts.transpileModule(read(p),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText)(exp);return exp;};
const {cancelledCourseId,cancellationLinks}=load('lib/course-notifications.ts');
const {latestMedicalDocuments}=load('lib/medical-roster.ts');
const id='11111111-2222-4333-8444-555555555555',event='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',n={tipo:'calendario',riferimento:id+':corso_annullato:'+event};
test('CONT-010 valid reference and role links, no external or malformed destinations',()=>{
 assert.equal(cancelledCourseId(n),id);
 assert.equal(cancelledCourseId({...n,riferimento:id+':corso_annullato'}),id);
 for(const bad of [{...n,tipo:'sollecito_certificato'},{...n,riferimento:'https://example.invalid'},{...n,riferimento:n.riferimento+'/x'},{...n,riferimento:null}])assert.deepEqual(cancellationLinks(bad,['amministratore']),[]);
 assert.deepEqual(cancellationLinks(n,[]),[]);
 assert.deepEqual(cancellationLinks(n,['consigliere_cda']),[]);
 assert.match(cancellationLinks(n,['segreteria'])[0].href,/^\/gestionale\/corsi\//);
 assert.equal(cancellationLinks(n,['istruttore'])[0].href,'/istruttore?tab=lezioni&edizione='+id);
 for(const role of ['socio','tutore'])assert.equal(cancellationLinks(n,[role])[0].href,'/area-personale/corsi?tab=iscrizioni');
 assert.equal(cancellationLinks(n,[],true)[0].href,'/area-personale/corsi?tab=iscrizioni');
 assert.equal(cancellationLinks(n,['istruttore','socio']).length,2);
});
test('CONT-010 notification name uses the current edition and both surfaces use validated references',()=>{
 assert.match(read('docs/release/CONT003B_CONT006_CANDIDATE.sql'),/pg_catalog\.format\('Il corso «%s» è stato annullato\..*NEW\.nome\)/);
 for(const path of ['app/notifiche/page.tsx','app/area-personale/page.tsx']){const s=read(path);assert.match(s,/creata_il,riferimento/);assert.match(s,/cancellationLinks\(n,/);}
});
test('CONT-011 overview uses actual uploaded latest document, not later empty metadata',()=>{
 const certs=[{id:'a',persona_id:'p',documento_id:'file',creato_il:'2026-11-28',stato_certificato:'valido'},{id:'b',persona_id:'p',documento_id:null,creato_il:'2026-11-29',stato_certificato:'mancante'}];
 assert.equal(latestMedicalDocuments(certs).get('p').id,'a');
 assert.equal(latestMedicalDocuments([...certs,{id:'c',persona_id:'p',documento_id:'new',creato_il:'2026-11-30',stato_certificato:'in_attesa'}]).get('p').id,'c');
 const p=read('app/area-personale/page.tsx');assert.match(p,/documento_id,creato_il/);assert.match(p,/latestMedicalDocuments\(certs\?\?\[\]\)/);assert.match(p,/cert=latestCertificates.get\(p.id\)/);
});
