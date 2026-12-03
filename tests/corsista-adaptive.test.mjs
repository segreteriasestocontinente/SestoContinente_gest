import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {adaptiveLessonFirst as first} from '../lib/personal-dashboard.ts';
test('eligible lesson priority is presentation only',()=>{
 assert.equal(first(true,null,true,false),true);
 assert.equal(first(true,'approvata',true,false),true);
 assert.equal(first(true,null,false,true),true);
 for(const state of ['bozza','integrazione_richiesta','inviata','in_verifica','respinta','unknown'])assert.equal(first(true,state,true,false),false);
 assert.equal(first(false,null,true,false),false);
 assert.equal(first(true,null,false,false),false);
});
test('contextual routes, no duplicated status tasks or Nereia banner',()=>{
 const home=readFileSync(new URL('../app/area-personale/page.tsx',import.meta.url),'utf8'),shell=readFileSync(new URL('../components/AppShell.tsx',import.meta.url),'utf8');
 assert.match(home,/sc-adaptive-status-grid/);assert.doesNotMatch(home,/sc-corsista-task-list|<NereiaProject/);
 assert.match(home,/linkedIds.filter\(id=>id===params.persona\)/);
 assert.ok(home.includes("href={'?tab=quote&persona='+person}"));
 assert.ok(shell.includes('personalNereia&&<div className="sc-personal-nereia">'));
 assert.ok(shell.includes('!personalNereia&&<NereiaProject compact'));
});
