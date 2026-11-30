import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const form=readFileSync(new URL('../components/ApplicationReviewForm.tsx',import.meta.url),'utf8');
const page=readFileSync(new URL('../app/gestionale/richieste/[id]/page.tsx',import.meta.url),'utf8');
const action=readFileSync(new URL('../app/actions.ts',import.meta.url),'utf8');
test('matching member identity stays in the application review',()=>{
 assert.match(page,/select\('id,nome,cognome,data_nascita,codice_fiscale,luogo_nascita'\)/);
 assert.match(page,/existingPerson=match\.data;/);
 assert.match(form,/existingPerson\.nome/);
 assert.match(form,/existingPerson\.codice_fiscale/);
 assert.match(form,/name="persona_esistente" value=\{existingPerson\.id\}/);
 assert.doesNotMatch(form,/target="_blank"|\/gestionale\/soci\//);
});
test('linking retains explicit checks, mandatory motivation and server RPC',()=>{
 assert.match(form,/!linkConfirmed\|\|note\.trim\(\)\.length<10/);
 assert.match(form,/name="collegamento_confermato"/);
 assert.match(form,/\{!existingPerson&&noteField\}/);
 assert.match(form,/disabled=\{pending\|\|!confirmed\|\|blocked\}/);
 assert.match(action,/rpc\('collega_anagrafica_e_approva'/);
});
