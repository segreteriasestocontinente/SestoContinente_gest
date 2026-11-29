const assert=require('node:assert/strict'),fs=require('node:fs'),{Client}=require('pg');
const url=process.env.QA_DB_URL;
assert.ok(process.env.QA_ISOLATED_ENV==='true'&&url&&['localhost','127.0.0.1'].includes(new URL(url).hostname));
(async()=>{const db=new Client({connectionString:url});await db.connect();try{
 const expected=JSON.parse(fs.readFileSync('docs/release/RC_HOSTED_SCHEMA_FINGERPRINT.json')).groups;
 const actual={};for(const r of (await db.query(fs.readFileSync('scripts/rc-schema-fingerprint.sql','utf8'))).rows)(actual[r.kind]??={})[r.key]=r.fingerprint;
 const report={};let differences=0;
 for(const kind of new Set([...Object.keys(expected),...Object.keys(actual)])){const a=expected[kind]||{},b=actual[kind]||{},missing=Object.keys(a).filter(k=>!(k in b)),extra=Object.keys(b).filter(k=>!(k in a)),changed=Object.keys(a).filter(k=>k in b&&a[k]!==b[k]);differences+=missing.length+extra.length+changed.length;report[kind]={hosted:Object.keys(a).length,local:Object.keys(b).length,missing,extra,changed};}
 fs.writeFileSync(process.env.QA_WORK_DIR+'/schema-comparison.json',JSON.stringify({differences,report},null,2));
 console.log(JSON.stringify({differences,report}));
 assert.equal(differences,0,'Review actual catalog differences before any migration-registry repair; do not auto-accept');
}finally{await db.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
