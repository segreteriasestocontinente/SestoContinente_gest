import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const ts=require('typescript');
const courseTools={};
new Function('exports','require',ts.transpileModule(readFileSync(new URL('../lib/course-tools.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(courseTools,require);
const recovery={};
new Function('exports','require',ts.transpileModule(readFileSync(new URL('../lib/medical-upload-recovery.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(recovery,require);
const fixedToday=()=>courseTools.todayRome(new Date('2026-11-26T12:00:00Z'));
const source=readFileSync(new URL('../app/area-personale/certificato/actions.ts',import.meta.url),'utf8');
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});

test('Il certificato originale è conservato quando la conferma del database è incerta',async()=>{
  const removed=[];
  let responseCode='',linked=null,lookupError=null;
  const storage={upload:async()=>({error:null}),remove:async paths=>{removed.push(...paths);return {error:null};}};
  const query={
    insert:()=>query,select:()=>query,eq:()=>query,single:async()=>({data:{id:'documento'}}),
    maybeSingle:async()=>({data:linked,error:lookupError}),
  };
  const supabase={
    from:()=>query,
    rpc:async name=>name==='registra_certificato_personale'?{error:{code:responseCode}}:{data:true,error:null},
  };
  const dependencies={
    '@/lib/medical-upload-recovery':recovery,
    '@/lib/security':{requireUser:async()=>({supabase,user:{id:'account'}})},
    '@/lib/course-tools':{...courseTools,UUID_RE:/^persona$/,todayRome:fixedToday},
    '@/lib/supabase/admin':{createAuthAdmin:()=>({rpc:async(name,payload)=>{assert.equal(name,'riserva_documento_verificato_p0');assert.ok(payload.p_dati.impronta_invii_p0);return {data:'documento',error:null};},storage:{from:()=>storage}})},
    '@/lib/file-certificato':{tipoCertificato:()=>'pdf',certificatoAmmesso:()=>true},
    'next/cache':{revalidatePath:()=>{}},
  };
  const actions={};
  new Function('exports','require',outputText)(actions,id=>dependencies[id]??require(id));
  const data=new FormData();
  data.set('persona_id','persona');data.set('rilasciato_il','2026-11-01');data.set('scade_il','2027-11-01');
  data.set('file',new File(['sintetico'],'test.pdf',{type:'application/pdf'}));
  assert.match((await actions.caricaCertificato(data)).error,/verificare/);
  responseCode='P0001';lookupError={code:'503'};
  assert.match((await actions.caricaCertificato(data)).error,/verificare/);
  linked={id:'certificato'};lookupError=null;
  assert.equal((await actions.caricaCertificato(data)).error,null);
  assert.equal(removed.length,0);
  linked=null;
  assert.match((await actions.caricaCertificato(data)).error,/verificare/);
  assert.equal(removed.length,0,'a definitive failure must also preserve the recoverable reservation and bytes');
});
