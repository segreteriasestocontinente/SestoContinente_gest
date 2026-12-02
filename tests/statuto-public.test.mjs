import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
function load(path,deps={}){
 const raw=readFileSync(new URL('../'+path,import.meta.url),'utf8'),js=ts.transpileModule(raw,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};new Function('exports','require',js)(exports,id=>deps[id]??require(id));return exports;
}
const lib=load('lib/statuto-public.ts',{'./application-config':load('lib/application-config.ts')});
const pdf=Buffer.from('%PDF-1.7\nSynthetic fixture only');
const pin=createHash('sha256').update(pdf).digest('hex');
const url='https://www.sestocontinente.it/wp-content/uploads/2024/05/statuto_2024.pdf';
const env={STATUTO_VERSION:'2024',NEXT_PUBLIC_STATUTO_URL:url,STATUTO_SHA256:pin};
test('ERR-001B: configured official URL, version and separate download, fail closed for absent hash or test mode',()=>{
 assert.deepEqual(lib.publicStatuto(env),{url,version:'2024',downloadUrl:'/statuto/download?versione=2024'});
 assert.equal(lib.publicStatuto({...env,STATUTO_SHA256:''}).downloadUrl,'');
 assert.equal(lib.publicStatuto({...env,SESTO_TEST_MODE:'true'}).url,'');
 for(const bad of ['https://evil.example/statuto_2024.pdf','https://www.sestocontinente.it.evil.example/wp-content/uploads/2024/05/statuto_2024.pdf','https://www.sestocontinente.it/wp-content/uploads/2024/05/statuto_2024.pdf?x=1','https://www.sestocontinente.it/wp-content/uploads/2024/05/other.pdf','http://www.sestocontinente.it/wp-content/uploads/2024/05/statuto_2024.pdf'])assert.equal(lib.publicStatuto({...env,NEXT_PUBLIC_STATUTO_URL:bad}).url,'');
});
test('ERR-001B: download requires exact version, approved hash, PDF MIME/signature, no redirect, bounded length',async()=>{
 const fetcher=async (href,options)=>{assert.equal(href,url);assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');return new Response(pdf,{headers:{'content-type':'application/pdf'}});};
 assert.deepEqual(Buffer.from(await lib.verifiedStatuto('2024',env,fetcher)),pdf);
 assert.equal(await lib.verifiedStatuto('2023',env,()=>{throw Error('must not fetch');}),null);
 assert.equal(await lib.verifiedStatuto('2024',{...env,STATUTO_SHA256:'0'.repeat(64)},fetcher),null);
 assert.equal(await lib.verifiedStatuto('2024',env,async()=>new Response(pdf,{headers:{'content-type':'text/html'}})),null);
 assert.equal(await lib.verifiedStatuto('2024',env,async()=>new Response(pdf,{headers:{'content-type':'application/pdf','content-length':'999999999'}})),null);
 assert.equal(await lib.verifiedStatuto('2024',env,async()=>{throw Error('network');}),null);
});
test('ERR-001B: public endpoint exposes only verified PDF, attachment and no-store',async()=>{
 const {GET}=load('app/statuto/download/route.ts',{'@/lib/statuto-public':{verifiedStatuto:async v=>v==='2024'?new Uint8Array(pdf).buffer:null}});
 const ok=await GET(new Request('https://example.invalid/statuto/download?versione=2024'));
 assert.equal(ok.status,200);assert.match(ok.headers.get('content-disposition'),/^attachment;/);assert.match(ok.headers.get('cache-control'),/no-store/);
 assert.equal((await GET(new Request('https://example.invalid/statuto/download?versione=old'))).status,503);
});
