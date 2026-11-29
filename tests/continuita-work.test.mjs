import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('Creazione e modifica socio: stesso componente provincia e fallback lato server',()=>{
 const page=read('app/gestionale/moduli/[modulo]/page.tsx');
 assert.match(page,/<ComuneProvincia key=\{f.name\} tipo="nascita"/);
 assert.match(page,/<ComuneProvincia key=\{f.name\} tipo="residenza"/);
 assert.match(read('app/module-actions.ts'),/await compilaProvincia\(form,'nascita'\);await compilaProvincia\(form,'residenza'\)/);
});
test('Istruttore: piscina associata alla lezione sia nella lista sia nel registro',()=>{
 const page=read('app/istruttore/page.tsx');
 assert.match(page,/select\('id,edizione_id,titolo,inizio,fine,piscina_id,materiale,esercizi'\)/);
 assert.match(page,/from\('piscine'\)\.select\('id,nome'\)\.in\('id',group\)/);
 assert.match(page,/poolName\(l.piscina_id\)/);assert.match(page,/poolName\(lesson.piscina_id\)/);
});
test('Panoramica socio: brevetti verificati distinti dalle richieste pendenti',()=>{
 const page=read('app/area-personale/page.tsx');
 assert.match(page,/eq\('stato_verifica','verificato'\)/);
 assert.match(page,/eq\('stato_verifica','in_attesa'\)/);
 assert.match(page,/brevetti in attesa di verifica/);
 assert.match(page,/Nessun brevetto verificato/);
});
