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
test('linking requires one explicit confirmation, no manual motivation and preserves server audit',()=>{
 assert.doesNotMatch(form,/linkIncomplete|linkConfirmed|note\.trim\(\)\.length<10/);
 assert.match(form,/name="collegamento_confermato"/);
 assert.match(form,/\{!existingPerson&&<label className="check-label"><input name="verifiche_confermate"/);
 assert.match(form,/if\(existingPerson&&confirmed\)data\.set\('verifiche_confermate','on'\)/);
 assert.match(action,/form\.get\('collegamento_confermato'\)!=='on'/);
 assert.match(action,/p_nota_interna:'Conferma esplicita delle verifiche e del collegamento tramite checkbox\.'/);
 assert.doesNotMatch(action,/internal\.length<10/);
 assert.match(form,/disabled=\{pending\|\|!confirmed\|\|blocked\}/);
 assert.match(action,/rpc\('collega_anagrafica_e_approva'/);
});
