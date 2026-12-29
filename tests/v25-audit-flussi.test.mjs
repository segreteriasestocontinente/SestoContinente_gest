import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
// These unit fixtures describe the legacy env-based config; managed legal is exercised in its own local E2E.
process.env.SESTO_LEGAL_MANAGED='false';
function load(path,deps={}){
 const js=ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const exports={};new Function('exports','require',js)(exports,id=>deps[id]??require(id));return exports;
}
const redirect=path=>{throw new Error('redirect:'+path);};
const form=(values)=>{const f=new FormData();for(const [k,v] of Object.entries(values))f.set(k,v);return f;};
test('Autenticazione: spazi della password preservati in login e registrazione; sessione immediata instradata',async()=>{
 const received=[];
 const auth={signInWithPassword:async v=>{received.push(v);return {data:{session:{}},error:null};},signUp:async v=>{received.push(v);return {data:{session:{}},error:null};}};
 const actions=load('app/actions.ts',{
  '@/lib/registrazione':{informativaRegistrazione:()=>({url:'https://example.test/privacy',versione:'1',test:false})},
  '@/lib/scelte':{versioneImmagini:'1'},'@/lib/application-input':load('lib/application-input.ts'),'@/lib/codice-fiscale':{},'next/navigation':{redirect},'next/cache':{},
  '@/lib/supabase/server':{createClient:async()=>({auth})},'@/lib/security':{},'@/lib/auth-verification':load('lib/auth-verification.ts'),'@/lib/application-config':{applicationLegalConfig:()=>({configured:true,testMode:false,statutoVersion:'1',privacyVersion:'1'})},'@/lib/application-review':{},'@/lib/anagrafica':load('lib/anagrafica.ts'),'@/lib/verifica-anagrafica':{verificaDocumento:async()=>undefined},'@/lib/province-comuni':load('lib/province-comuni.ts',{'./comuni-anpr.json':require('../lib/comuni-anpr.json')})
 });
 const old=process.env.NEXT_PUBLIC_SITE_URL;process.env.NEXT_PUBLIC_SITE_URL='https://example.test';
 try{
  const password='  password 123 ';
  assert.deepEqual(await actions.loginAction(form({email:' user@example.test ',password})),{next:'/smista'});
  assert.deepEqual(await actions.registerAction(form({email:'user@example.test',password,confirm:password,nome:'Mario',cognome:'Rossi',data_nascita:'1980-01-01',luogo_nascita:'Firenze',stato_nascita:'Italia',indirizzo:'Via Test',comune:'Firenze',cap:'50100',telefono:'000000',flag_statuto:'on',flag_privacy:'on',statuto_versione_vista:'1',privacy_versione_vista:'1',immagini_versione_vista:'1',immagini_checkbox:'1'})),{next:'/richiesta/nuova'});
  assert.equal(received[0].password,password);assert.equal(received[1].password,password);
  assert.equal(received[0].email,'user@example.test');
 }finally{if(old===undefined)delete process.env.NEXT_PUBLIC_SITE_URL;else process.env.NEXT_PUBLIC_SITE_URL=old;}
});
test('Istruttore: campo vuoto o manipolato non registra assenze; scelta no esplicita invece salva',async()=>{
 const writes=[];
 const role={select:()=>role,eq:()=>role,maybeSingle:async()=>({data:{ruolo:'istruttore'}})};
 const lesson={select:()=>lesson,eq:()=>lesson,maybeSingle:async()=>({data:{id:'l',edizione_id:'e',annullata_il:null}})};const enrolled={select:()=>enrolled,eq:()=>enrolled,in:()=>enrolled,maybeSingle:async()=>({data:{id:'i'}})};
 const db={rpc:async(name,args)=>{
  if(name==='insegna_edizione')return {data:true};
  assert.equal(name,'salva_presenze_confrontate');assert.equal(args.p_lezione,ids.lezione_id);
  writes.push(...args.p_righe);return {error:null};
 },from:table=>({ruoli_utente:role,lezioni:lesson,iscrizioni_corsi:enrolled})[table]};
 const {recordAttendance}=load('app/istruttore/actions.ts',{'@/lib/course-tools':load('lib/course-tools.ts'),'next/navigation':{redirect},'next/cache':{revalidatePath:()=>{}},'@/lib/security':{requireUser:async()=>({supabase:db,user:{id:'x'}})}});
 const ids={lezione_id:'11111111-1111-4111-8111-111111111111',persona_id:'22222222-2222-4222-8222-222222222222'};
 for(const presente of ['', 'invalid'])assert.match((await recordAttendance(form({...ids,presente}))).error,/esplicitamente/);
 assert.equal(writes.length,0);
 assert.match((await recordAttendance(form({...ids,presente:'no'}))).error,/Ricarica/);
 assert.equal(writes.length,0);
 const snapshot={id:null,presente:null,nota_didattica:null};
 await assert.rejects(recordAttendance(form({...ids,attesa_presenza:JSON.stringify(snapshot),presente:'no',nota_didattica:'nota'})),/redirect:\/istruttore\?tab=presenze.*msg=ok/);
 assert.deepEqual(writes[0].attesa,snapshot);assert.equal(writes[0].persona_id,ids.persona_id);assert.equal(writes[0].presente,false);assert.equal(writes[0].nota_didattica,'nota');
});
test('Esportazione CSV: protezione delle formule precedute da spazi, tabulazioni o ritorni a capo',async()=>{
 const values=['=1+1','  =1+1','\t@SUM(A1)','\n+1','\uFEFF-1','testo normale','testo "citato"'];
 const query={select:()=>query,order:()=>query,range:async()=>({data:values.map((nome,i)=>({id:String(i),nome})),error:null})};
 const {GET}=load('app/gestionale/esporta/[modulo]/route.ts',{'@/lib/search-match':load('lib/search-match.ts'),'@/lib/finance-ui':{movementFilter:()=>({})},'@/lib/course-tools':{UUID_RE:/^[0-9a-f-]{36}$/i},'@/lib/security':{requireStaff:async()=>({supabase:{from:()=>query},user:{}})},'@/lib/modules':load('lib/modules.ts'),'@/lib/module-ui':load('lib/module-ui.ts'),'@/lib/secretariat':load('lib/secretariat.ts'),'@/lib/calendar-tools':load('lib/calendar-tools.ts',{'./course-tools':load('lib/course-tools.ts')}),'@/lib/course-ui':load('lib/course-ui.ts'),'@/lib/certificati':load('lib/certificati.ts'),'@/lib/pagine':load('lib/pagine.ts')});
 const response=await GET(new Request('https://example.test'),{params:Promise.resolve({modulo:'anagrafiche'})});
 assert.equal(response.status,200);
 const csv=await response.text();
 for(const value of values.slice(0,5))assert.ok(csv.includes('"'+ "'" +value+'"'),JSON.stringify(value));
 assert.ok(csv.includes('"testo normale"'));assert.ok(csv.includes('"testo ""citato"""'));
});
test('Area personale: saldo ufficiale della stagione attiva, non somma pagamenti campionati',()=>{
 const s=read('app/area-personale/page.tsx');
 assert.match(s,/from\('stagioni'\).*eq\('attiva',true\)/);
 assert.match(s,/from\('saldi_quote'\).*eq\('stagione_id',season.id\)/);
 assert.match(s,/from\('adesioni'\).*eq\('stagione_id',season.id\)/);
 assert.doesNotMatch(s,/from\('pagamenti'\)/);
 assert.match(s,/quota\.residuo/);
 assert.ok(s.includes('person=encodeURIComponent(p.id)'));assert.ok(s.includes("'/area-personale/certificato?persona='+person"));
});
test('Report: conteggi esatti e residui ufficiali, finestre di calendario italiane',()=>{
 const s=read('app/gestionale/report/page.tsx');
 assert.match(s,/tutteLePagine\(\(da,a\)=>supabase\.from\('saldi_quote'\).*gt\('residuo',0\).*range\(da,a\)/);
 assert.match(s,/reportPeriod\(today,s\.periodo,s\.dal,s\.al\)/);assert.match(s,/romeDay\(l\.inizio\)/);
 assert.doesNotMatch(s,/from\('pagamenti'\)/);
});
test('Iscrizioni: paginazione nella stessa sezione, dati incompleti non trasformati in zero',()=>{
 const s=read('app/gestionale/corsi/page.tsx');
 assert.match(s,/iscrizioni\?'\/gestionale\/moduli\/iscrizioni':'\/gestionale\/corsi'/);
 assert.match(s,/const pageHref=\(page:number\)=>base\+/);assert.match(s,/href=\{pageHref\}/);assert.match(s,/p:String\(page\)/);
 assert.match(s,/enrollmentError\?'—':n/);
 assert.match(read('app/area-personale/corsi/page.tsx'),/isDirector:p\.id===editions\?\.find\(e=>e\.id===edition\)\?\.direttore_id/);
});
test('Calendario: tutti gli editor di lezioni esistenti usano il percorso guidato',()=>{
 const page=read('app/gestionale/moduli/[modulo]/page.tsx'),actions=read('app/module-actions.ts');
 assert.match(page,/if\(modulo==='calendario'&&editId\)redirect/);
 assert.match(actions,/if\(key==='calendario'&&id\)redirect/);
});
test('Certificati: modifica diretta non eredita lo stato, ricerca include allievi senza record',()=>{
 const page=read('app/gestionale/moduli/[modulo]/page.tsx');
 assert.match(page,/if\(!editId&&medical&&stato/);
 assert.ok(page.includes("supabase.from('allievi_senza_certificato')"));
 assert.ok(page.includes("matchesLocalSearch([p.cognome,p.nome].filter(Boolean).join(' '),medicalTerms)"));
 assert.ok(page.includes("matching.slice((missingPage-1)*perPage,missingPage*perPage)"));
 assert.ok(page.includes('archive.error?null:matching.length'));
 assert.match(page,/missingTotal\?\.count/);
});
test('Istruttore: presenza e nota salvate riproposte; valori nulli non diventano assenti',()=>{
 const s=read('app/istruttore/page.tsx');
 assert.match(s,/from\('presenze'\)/);
 assert.match(s,/saved\?\.presente===true\?"si":saved\?\.presente===false\?"no":""/);
 assert.match(s,/saved\?\.nota_didattica/);
 assert.match(s,/from\('gest_elenco_documenti'\).*eq\('ambito','didattica'\).*in\('edizione_id'/);
});
test('Domanda: nessun avviso di collaudo in produzione; il form mostra quello condizionale',()=>{
 assert.doesNotMatch(read('app/richiesta/nuova/page.tsx'),/Ambiente tecnico di prova/);
 assert.match(read('components/ApplicationForm.tsx'),/\{testMode&&/);
});
test('Selettore iscrizioni: il reset del modulo ripristina anche gli stati React',()=>{
 const s=read('components/EligibleEnrollmentSelect.tsx');assert.match(s,/addEventListener\('reset',reset\)/);assert.match(s,/setEdition\(''\);setPerson\(''\)/);
});
