import test from 'node:test';
import assert from 'node:assert/strict';
import {personalAdhesionEntry as entry} from '../lib/personal-adhesion-entry.ts';
import {readFileSync} from 'node:fs';
test('no account application exposes exactly the existing form; active historical member is not prompted to duplicate',()=>{
 assert.equal(entry(null,false).label,'Richiedi adesione');assert.equal(entry(undefined,false).href,'/richiesta/nuova');
 assert.equal(entry(null,true).href,'?tab=tessere');
});
test('existing application is resumed only when editable, never duplicated',()=>{
 for(const s of ['bozza','integrazione_richiesta'])assert.equal(entry(s,false).href,'/richiesta/nuova');
 for(const s of ['inviata','in_verifica','approvata','respinta','unknown'])assert.equal(entry(s,false).href,'/richiesta/stato');
 assert.equal(entry('approvata',false).title,'Domanda approvata');
});
test('prominent account-level application action, existing workflow and scoped responsive design',()=>{
 const home=readFileSync(new URL('../app/area-personale/page.tsx',import.meta.url),'utf8'),css=readFileSync(new URL('../app/personal-ui.css',import.meta.url),'utf8');
 assert.match(home,/personalAdhesionEntry\(request\?\.stato,ownActive\)/);
 assert.match(home,/href=\{adhesionEntry\.href\}/);
 assert.equal((home.match(/href=\{adhesionEntry\.href\}/g)||[]).length,1);
 assert.match(home,/request\?'\/richiesta\/stato':'\/richiesta\/nuova'/);
 assert.match(home,/CDA_V14_BETA==='1'\?<ButtonLink href="\/area-personale\/cda-v14"/);
 assert.match(css,/\.sc-personal-dashboard\.sc-corsista-refinement/);
 assert.match(css,/@media\(max-width:600px\)\{\.sc-corsista-hero/);
 assert.match(home,/membershipKnown&&own\.some/);
});
