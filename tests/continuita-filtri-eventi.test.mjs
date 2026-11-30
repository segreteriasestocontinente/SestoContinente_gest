import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const exp={};
new Function('exports','require',ts.transpileModule(read('lib/event-ui.ts'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText)(exp,()=>({UUID_RE:/^[a-f0-9-]{36}$/i}));
test('CONT-015 explicit cancellation filter wins over default upcoming exclusion',()=>{
 for(const period of ['','prossimi','passati'])for(const state of ['','aperto','chiuso','annullato'])
  assert.equal(exp.excludesCancelledEvents(period,state),period==='prossimi'&&state!=='annullato');
 const p=read('app/gestione-eventi/page.tsx');
 assert.match(p,/if\(periodo==='prossimi'\)query=query.gte\('al',from\);/);
 assert.match(p,/if\(excludesCancelledEvents\(periodo,stato\)\)query=query.neq\('stato','annullato'\)/);
 assert.match(p,/if\(stato\)query=query.eq\('stato',stato\)/);
});
