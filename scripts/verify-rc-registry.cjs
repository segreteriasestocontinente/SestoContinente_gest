const assert=require('node:assert/strict'),fs=require('node:fs'),{Client}=require('pg');
const url=process.env.QA_DB_URL;
assert.ok(process.env.QA_ISOLATED_ENV==='true'&&url&&['localhost','127.0.0.1'].includes(new URL(url).hostname));
const manifest=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
(async()=>{const db=new Client({connectionString:url});await db.connect();try{
 const {rows}=await db.query('select version from supabase_migrations.schema_migrations order by version');
 assert.deepEqual(rows.map(x=>x.version),manifest.map(x=>x.target.slice(0,14)).sort());
 const {rows:[r]}=await db.query("select count(*)::int as n from pg_proc where pronamespace='public'::regnamespace and proname like 'sc_perf_%'");
 assert.equal(r.n,0,'structural performance RPC installed');
 const {rows:[f]}=await db.query("select to_regprocedure('public.elimina_edizione_annullata_vuota(uuid)') is not null as hotfix");assert.equal(f.hotfix,true);
 console.log('PASS exact canonical local registry and no performance RPC');
}finally{await db.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
