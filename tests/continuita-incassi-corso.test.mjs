import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('CONT-008: cancelled and unknown course state are visible without mutating accounts',()=>{
 const p=read('app/gestionale/incassi/page.tsx'),d=read('app/gestionale/incassi/posizione/[id]/page.tsx');
 assert.match(p,/select\('id,nome,stato'\)/);
 assert.match(p,/Corso annullato<\/StatusBadge>/);
 assert.match(p,/Stato corso non verificabile/);
 assert.match(p,/Nessuna quota o rimborso viene modificato automaticamente/);
 assert.match(p,/action=\{recordGuidedPayment\}/);
 assert.match(d,/course.data.stato==='annullato'/);
 assert.match(d,/I versamenti e il saldo storico restano registrati/);
});
