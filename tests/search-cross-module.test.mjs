import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const js=ts.transpileModule(read('lib/search-match.ts'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const exports={};new Function('exports',js)(exports);
const {localSearchTerms,matchesLocalSearch}=exports;
const match=(label,query)=>matchesLocalSearch(label,localSearchTerms(query));
test('Search matches accents, case, partial names and reverse word order',()=>{
 for(const query of ['eva','ÉVA','eva rossi','ross eva','  ROSSI    EVA  '])assert.equal(match('Rossi Éva',query),true,query);
 assert.equal(match('Rossi Éva','rossi mario'),false);
});
test('Search accepts straight and curly apostrophes, and empty queries',()=>{
 for(const query of ["D'Angelo","D’Angelo",'angelo d',''])assert.equal(match("D’Angelo Giulia",query),true,query);
 assert.equal(match('D’Angelo Giulia','Verdi'),false);
});
test('Selected option remains available without inflating result count',()=>{
 const src=read('components/ui/SearchableSelect.tsx');
 assert.match(src,/option\.value===selected\|\|ids\.has\(option\.value\)/);
 assert.match(src,/\{matches\.length\} risultati/);
});
test('Medical register applies shared matching and retains date constraints',()=>{
 const src=read('components/MedicalRegister.tsx');
 assert.match(src,/matchesLocalSearch\(r\.sort_cognome\+' '\+r\.sort_nome,terms\)/);
 assert.match(src,/!dal\|\|Boolean/);
 assert.match(src,/!al\|\|Boolean/);
});
test('Global search includes equipment serial number without changing role restrictions',()=>{
 const src=read('app/global-search-actions.ts');
 assert.match(src,/select\('id,codice,categoria,marca,modello,matricola'\)/);
 assert.match(src,/scan\('Attrezzature',\(da,a\)=>equipment\.range\(da,a\),\['codice','categoria','marca','modello','matricola'\]/);
 assert.match(src,/row\.matricola/);
 assert.match(src,/if\(staff\)\{/);
 assert.doesNotMatch(src,/service_role|createAdminClient/);
});
