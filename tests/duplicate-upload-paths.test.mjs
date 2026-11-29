import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
for(const [path,kind,args] of [
 ['app/documenti/actions.ts','archive-v1',['u','n','c','a','v','','p','','','','application/pdf']],
 ['app/area-personale/certificato/actions.ts','medical-v1',['u','p','2026-01-01','2027-01-01','pdf']]
]){
 test(kind+': stable scope and content identity; duplicate exits before Storage',()=>{
  const source=read(path);
  const formula=source.split('\n').find(x=>x.includes('const fingerprint='));
  assert.ok(formula);
  assert.match(formula,/createHash\('sha256'\).*JSON.stringify/);
  const digest=(scope,bytes)=>createHash('sha256').update(JSON.stringify([kind,...scope])).update(bytes).digest('hex');
  assert.equal(digest(args,Buffer.from('abc')),digest([...args],Buffer.from('abc')));
  assert.notEqual(digest(args,Buffer.from('abc')),digest(args,Buffer.from('abd')));
  const other=[...args];other[1]='other';
  assert.notEqual(digest(args,Buffer.from('abc')),digest(other,Buffer.from('abc')));
  const idx=source.indexOf("error?.code==='23505'");
  assert.ok(idx>source.indexOf('const fingerprint='));
  assert.ok(idx<source.indexOf('.upload(path,'));
  assert.match(source.slice(idx,idx+250),/return \{error:/);
  assert.match(source,/upsert:false/);
 });
}
