import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const source=readFileSync(new URL('../proxy.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function cookies(){
 const map=new Map();
 return {getAll:()=>[...map.values()],set:(name,value,options={})=>{const c=typeof name==='object'?name:{...options,name,value};map.set(c.name,c);}};
}
async function run(batches){
 const request={cookies:cookies()};
 const exports={};
 const deps={'next/server':{NextResponse:{next:()=>({cookies:cookies(),headers:new Headers()})}},
 '@supabase/ssr':{createServerClient:(_url,_key,{cookies:adapter})=>({auth:{getUser:async()=>{for(const batch of batches)adapter.setAll(batch.cookies,batch.headers);return {data:{user:null},error:null};}}})}};
 new Function('exports','require',js)(exports,id=>deps[id]??require(id));
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://example.test';
 process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY='synthetic-key';
 try{return {response:await exports.proxy(request),request};}
 finally{for(const [k,v] of [['NEXT_PUBLIC_SUPABASE_URL',url],['NEXT_PUBLIC_SUPABASE_ANON_KEY',key]]){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
}
test('AUTH-007: session refresh propagates anti-cache headers and preserves cookie attributes',async()=>{
 const {response,request}=await run([{cookies:[{name:'synthetic-session',value:'new',options:{httpOnly:true,secure:true,path:'/'}}],headers:{'Cache-Control':'private, no-store','Expires':'0','Pragma':'no-cache'}}]);
 assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.equal(response.headers.get('expires'),'0');
 assert.equal(response.headers.get('pragma'),'no-cache');
 assert.deepEqual(response.cookies.getAll(),[{name:'synthetic-session',value:'new',httpOnly:true,secure:true,path:'/'}]);
 assert.equal(request.cookies.getAll()[0].value,'new');
});
test('AUTH-008: consecutive cookie writes retain deletion and replacement instructions',async()=>{
 const {response}=await run([{cookies:[{name:'old-chunk',value:'',options:{maxAge:0,path:'/'}}],headers:{}},{cookies:[{name:'new-chunk',value:'new',options:{path:'/'}}],headers:{}}]);
 assert.deepEqual(response.cookies.getAll().map(x=>[x.name,x.value,x.maxAge]),[['old-chunk','',0],['new-chunk','new',undefined]]);
 assert.equal(response.headers.get('cache-control'),'private, no-store');
});
test('AUTH-009: no refresh leaves public response unchanged',async()=>{
 const {response}=await run([]);
 assert.equal(response.headers.get('cache-control'),null);
 assert.equal(response.cookies.getAll().length,0);
});
