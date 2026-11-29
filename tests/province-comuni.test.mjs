import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const source=readFileSync(new URL('../lib/province-comuni.ts',import.meta.url),'utf8');
const exports={};
new Function('exports','require',ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText)(exports,require);
const {cercaProvince,compilaProvincia}=exports;
test('Province da archivio locale: Roma, Bologna, Maranello; estero e comune sconosciuto',async()=>{
 assert.deepEqual(await cercaProvince('Roma','Italia','nascita','1980-01-01'),['RM']);
 assert.deepEqual(await cercaProvince('Bologna','IT','residenza'),['BO']);
 assert.deepEqual(await cercaProvince('  maranello ','Italia','residenza'),['MO']);
 assert.deepEqual(await cercaProvince('Roma','Francia','nascita','1980-01-01'),[]);
 assert.deepEqual(await cercaProvince('Comune inesistente 123','Italia','residenza'),[]);
});
test('Compila soltanto provincia mancante, senza modificare i dati precedenti',async()=>{
 const form=new FormData();form.set('comune','Maranello');form.set('stato_residenza','Italia');
 await compilaProvincia(form,'residenza');assert.equal(form.get('provincia_residenza'),'MO');
 form.set('provincia_residenza','XX');await compilaProvincia(form,'residenza');assert.equal(form.get('provincia_residenza'),'XX');
});
