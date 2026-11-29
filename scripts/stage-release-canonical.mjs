// Build immutable canonical migration set in a disposable runner directory.
import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve('.'),out=resolve(process.argv[2]||'.');
assert.equal(process.env.QA_ISOLATED_ENV,'true');
assert.ok(out!==root&&!out.startsWith(root+'/'),'output must be outside repository');
const m=JSON.parse(await readFile('docs/release/RC_CANONICAL_MANIFEST.json','utf8'));
await mkdir(out,{recursive:true});
assert.deepEqual(await readdir(out),[],'fresh output only');
const records=[], names=(await readdir('supabase/migrations')).filter(x=>x.endsWith('.sql')).sort();
assert.equal(names.length,33,'historical migration inventory changed; review manifest');
for(const alias of [...Object.keys(m.aliases),...m.excluded])assert.ok(names.includes(alias),alias);
const add=async(source,target)=>{
 assert.match(target,/^\d{14}_[a-zA-Z0-9_]+\.sql$/);
 assert.ok(!records.some(x=>x.target.slice(0,14)===target.slice(0,14)),'duplicate canonical version');
 const bytes=await readFile(source);
 await writeFile(join(out,target),bytes,{flag:'wx'});
 records.push({source,target,sha256:createHash('sha256').update(bytes).digest('hex')});
};
for(const name of names)if(!m.excluded.includes(name)&&!(process.argv.includes('--historical-only')&&name.startsWith('20261129191500_')))await add('supabase/migrations/'+name,m.aliases[name]||name);
for(const entry of m.additional)await add(entry.source,entry.target);
if(process.argv.includes('--with-acl'))await add(m.acl.source,m.acl.target);
records.sort((a,b)=>a.target.localeCompare(b.target));
assert.equal(records.length,process.argv.includes('--historical-only')?31:process.argv.includes('--with-acl')?33:32);
assert.ok(records.every(x=>!x.target.includes('snapshots')));
await writeFile(out+'.manifest.json',JSON.stringify(records,null,2)+'\n');
console.log('PASS canonical migration inventory '+records.length+' files, SHA256 recorded; performance RPC excluded');
