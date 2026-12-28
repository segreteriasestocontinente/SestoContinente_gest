import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const source=readFileSync(new URL('../lib/province-comuni.ts',import.meta.url),'utf8');
const exports={};
new Function('exports','require',ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText)(exports,id=>id==='./comuni-anpr.json'?require('../lib/comuni-anpr.json'):require(id));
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
test('La residenza verifica omonimi, cambio, indirizzo estero e provincia mancante',async()=>{
 const form=new FormData();
 form.set('comune','Castro');form.set('stato_residenza','ITALIA');
 assert.deepEqual(await cercaProvince('CASTRO','ITALIA','residenza'),['BG','LE']);
 assert.equal((await exports.verificaComune(form,'residenza')).field,'provincia_residenza');
 form.set('provincia_residenza','LE');assert.equal(await exports.verificaComune(form,'residenza'),undefined);
 form.set('comune','Modena');assert.equal((await exports.verificaComune(form,'residenza')).field,'provincia_residenza');
 form.delete('provincia_residenza');await exports.verificaComune(form,'residenza');assert.equal(form.get('provincia_residenza'),'MO');
 form.set('comune','LYON');form.set('stato_residenza','FRANCIA');form.delete('provincia_residenza');
 assert.equal(await exports.verificaComune(form,'residenza'),undefined);
});
test('Normalizzazione NFC, spazi, accenti, apostrofi, civico e credenziali',()=>{
 const mod={};new Function('exports',ts.transpileModule(readFileSync(new URL('../lib/anagrafica.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText)(mod);
 const form=new FormData();
 for(const k of ['nome','nome_tutore','emergenza_nome','localita','cittadinanza'])form.set(k,'  niccolo\u0300   d’angeli-rossi  ');
 for(const k of ['email','password','persona_id','url'])form.set(k,' aBc ');
 form.set('civico',' 12/a ');mod.normalizzaForm(form);mod.normalizzaForm(form);
 for(const k of ['nome','nome_tutore','emergenza_nome','localita','cittadinanza'])assert.equal(form.get(k),'NICCOLÒ D’ANGELI-ROSSI');
 for(const k of ['email','password','persona_id','url'])assert.equal(form.get(k),' aBc ');
 assert.equal(form.get('civico'),'12/A');
});
