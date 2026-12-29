import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
function load(path,dependencies={}){
 const js=ts.transpileModule(read(path),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const exports={};new Function('exports','require',js)(exports,id=>dependencies[id]??require(id));return exports;
}
const h=load('lib/course-ui.ts'),courseTools=load('lib/course-tools.ts'),pages=load('lib/pagine.ts');
const calendar=load('lib/calendar-tools.ts',{'./course-tools':courseTools});
const ed='12345678-1234-4234-8234-123456789abc',person='11111111-1111-4111-8111-111111111111',season='22222222-2222-4222-8222-222222222222',lesson='33333333-3333-4333-8333-333333333333';
function form(entries){const f=new FormData();for(const [k,v] of Object.entries(entries))f.set(k,v);return f;}
function actions(db){return load('app/gestionale/corsi/actions.ts',{'@/lib/course-ui':h,'@/lib/calendar-tools':calendar,'@/lib/course-tools':courseTools,'@/lib/pagine':pages,'@/lib/course-errors':{courseDuplicate:async()=>null},'@/lib/security':{requireStaff:async()=>({supabase:db})},'next/cache':{revalidatePath:()=>{}},'next/navigation':{redirect:href=>{throw Error('REDIRECT '+href);}}});}
function chain(data){const q={select:()=>q,eq:()=>q,is:()=>q,in:()=>q,order:()=>q,maybeSingle:async()=>({data,error:null}),limit:async()=>({data,error:null}),range:async()=>({data,error:null})};return q;}
test('Dieci viste URL e compatibilità dei collegamenti storici',()=>{
 assert.equal(h.courseTabs.length,10);
 assert.equal(h.courseTab(undefined,'iscritto'),'allievi');assert.equal(h.courseTab(undefined,'lezione_creata'),'lezioni');
 assert.equal(h.courseTab(undefined,undefined,lesson),'presenze');assert.equal(h.courseTab('brevetti','iscritto'),'brevetti');
 assert.equal(h.courseTab('__proto__'),'panoramica');assert.equal(h.legacyCourseTab('#composizione'),'lezioni');assert.equal(h.legacyCourseTab('#allievi'),'allievi');
 const s=read('app/gestionale/corsi/[id]/page.tsx');for(const [tab] of h.courseTabs)assert.match(s,new RegExp("tab==='"+tab+"'"));
 assert.match(s,/aria-current=\{tab===key\?'page':undefined\}/);assert.match(s,/<CourseLegacyAnchor\/>/);
 assert.match(h.courseViewHref(ed,'presenze','presenze_salvate',lesson),/tab=presenze&msg=presenze_salvate&lezione=/);
});
test('Filtri disciplina e livello con whitelist; paginazione conserva sezione e filtri',()=>{
 assert.equal(h.validDiscipline('ARA'),'ARA');assert.equal(h.validDiscipline('arbitrario'),'');
 assert.equal(h.validLevel('5'),5);assert.equal(h.validLevel('6'),null);
 const s=read('app/gestionale/corsi/page.tsx');assert.match(s,/corsi!inner/);assert.match(s,/eq\('corsi\.tipo',disciplina\)/);assert.match(s,/eq\('corsi\.livello',livello\)/);
 assert.match(s,/count:'exact'/);assert.match(s,/enrollmentError\?'—':n/);assert.match(s,/iscrizioni\?'\/gestionale\/moduli\/iscrizioni':'\/gestionale\/corsi'/);
 assert.match(s,/\?tab=allievi/);assert.match(s,/disciplina,livello:livello===null/);
});
test('Requisiti di iscrizione e contatto di emergenza: storico non confuso con ammissibilità',()=>{
 const base={isDirector:false,alreadyEnrolled:false,eligible:true,membership:'attiva',hasValidCard:true};
 assert.equal(h.enrollmentEligibility(base),'');
 assert.match(h.enrollmentEligibility({...base,isDirector:true}),/Istruttore responsabile/);
 assert.match(h.enrollmentEligibility({...base,alreadyEnrolled:true}),/già registrata/);
 assert.match(h.enrollmentEligibility({...base,eligible:false,membership:null}),/Adesione assente/);
 assert.match(h.enrollmentEligibility({...base,eligible:false,hasValidCard:false}),/Tesseramento/);
 assert.match(h.enrollmentEligibility({...base,unavailable:true}),/non verificabili/);
 assert.equal(h.emergencyPair('',''),true);assert.equal(h.emergencyPair('Nome',''),false);
 assert.equal(h.emergencyPair('','123456'),false);assert.equal(h.emergencyPair('Nome','123456'),true);
});
test('Letture a blocchi: oltre 100 ID, oltre 500 righe, deduplica ed errore non parziale',async()=>{
 const ids=Array.from({length:105},(_,i)=>'id'+i);
 const calls=[];const out=await h.readCourseChunks([...ids,ids[0]],async(keys,from,to)=>{calls.push([keys.length,from,to]);return {data:keys.length===100&&from===0?Array.from({length:500},(_,i)=>i):[1,2],error:null};});
 assert.deepEqual(calls,[[100,0,499],[100,500,999],[5,0,499]]);assert.equal(out.data.length,504);
 const failed=await h.readCourseChunks(ids,async keys=>keys.length===100?{data:[1],error:null}:{data:null,error:'errore'});assert.equal(failed.data,null);assert.equal(failed.error,'errore');
});
test('Azioni: direttore e requisiti mancanti non invocano RPC; contatto separato dall’iscrizione',async()=>{
 let director=person,eligible=true,qualified=false,assigned=false,calls=[];
 const db={from:table=>table==='edizioni_corsi'?chain({stagione_id:season,stato:'attivo',direttore_id:director}):table==='gest_soci_iscrivibili'?chain(eligible?[{persona_id:person}]:[]):table==='qualifiche_istruttori'?chain(qualified?[{id:person}]:[]):table==='assegnazioni_istruttori'?chain(assigned?[{id:person}]:[]):(()=>{throw Error('Tabella mock non prevista: '+table)})(),rpc:async(...args)=>{calls.push(args);return {error:null};}};
 const a=actions(db),f=form({edizione_id:ed,persona_id:person,stato:'iscritto',emergenza_nome:'Nome'});
 assert.match((await a.addEnrollment(f)).error,/istruttore responsabile/i);director=ed;
 eligible=false;
 assert.match((await a.addEnrollment(f)).error,/adesione/i);assert.equal(calls.length,0);
 eligible=true; // Il campo legacy eventualmente inviato deve essere ignorato.
 assert.match((await a.addEnrollment(f)).error,/requisiti specifici/);assert.equal(calls.length,0);
 f.set('requisiti_specifici_verificati','on');
 await assert.rejects(a.addEnrollment(f),/REDIRECT.*msg=iscritto/);
 assert.equal(calls.length,1);assert.equal(calls[0][0],'iscrivi_ordinaria_verificata');assert.equal(calls[0][1].p_requisiti_specifici,true);assert.equal(calls[0][1].p_motivo,null);assert.equal(calls[0][1].p_tutore,false);assert.equal('p_nome' in calls[0][1],false);
 qualified=true;assert.match((await a.addEnrollment(f)).error,/deroga/i);assert.equal(calls.length,1);
 f.set('deroga_istruttore','on');f.set('deroga_motivo','Istruttore ARA in corso APNEA');assigned=true;
 assert.match((await a.addEnrollment(f)).error,/stessa edizione/i);assert.equal(calls.length,1);
 assigned=false;await assert.rejects(a.addEnrollment(f),/REDIRECT.*msg=iscritto/);
 assert.equal(calls.length,2);assert.equal(calls[1][0],'iscrivi_ordinaria_verificata');assert.equal(calls[1][1].p_motivo,'Istruttore ARA in corso APNEA');
});
test('Creazione lezione: orario italiano, tipo coerente, RPC atomica e messaggio conflitto',async()=>{
 const calls=[];let error=null;
 const a=actions({rpc:async(...args)=>{calls.push(args);return {data:lesson,error};}});
 const f=form({edizione_id:ed,titolo:'Teoria',inizio:'2026-11-26T10:00',fine:'2026-11-26T11:00',tipo_lezione:'teoria'});
 f.set('piscina_id',season);assert.match((await a.createLesson(f)).error,/piscina/);assert.equal(calls.length,0);
 f.delete('piscina_id');f.set('inizio','2026-10-25T02:30');assert.ok((await a.createLesson(f)).error);assert.equal(calls.length,0);
 f.set('inizio','2026-11-26T10:00');error={code:'23P01'};assert.match((await a.createLesson(f)).error,/Nessuna lezione creata/);
 error=null;await assert.rejects(a.createLesson(f),/tab=lezioni.*lezione=/);
 assert.equal(calls[1][0],'crea_lezione_guidata');assert.equal(calls[1][1].p_inizio,'2026-11-26T09:00:00.000Z');assert.deepEqual(calls[1][1].p_corsie,[]);
});
test('Presenze: salva solo i valori espliciti degli allievi ammessi, ritorna alla stessa lezione',async()=>{
 let written;
 const db={from:table=>table==='lezioni'?chain({id:lesson}):table==='iscrizioni_corsi'?chain([{persona_id:person},{persona_id:season}]):(()=>{throw Error('Tabella inattesa '+table)})(),rpc:async(name,args)=>{written={name,args};return {error:null};}};
 const a=actions(db),snapshot={id:null,presente:null,nota_didattica:null},f=form({edizione_id:ed,lezione_id:lesson,pagina:'2',['pres_'+person]:'si',['pres_'+season]:'',['pres_'+ed]:'no'});
 assert.match((await a.recordClassAttendance(f)).error,/Registro non aggiornato/);
 f.set('attesa_'+person,JSON.stringify(snapshot));
 await assert.rejects(a.recordClassAttendance(f),/tab=presenze.*lezione=.*&p=2/);
 assert.deepEqual(written,{name:'salva_presenze_confrontate',args:{p_lezione:lesson,p_righe:[{persona_id:person,attesa:snapshot,presente:true,modifica_nota:false}]}});
 f.set('attesa_'+person,JSON.stringify({...snapshot,id:person,presente:true}));
 assert.match((await a.recordClassAttendance(f)).error,/Nessuna presenza modificata/);
});
test('Vincoli SQL già presenti e versioni protette; stampe complete o errore',()=>{
 const sql=read('supabase/migrations/20261125223000_patch_0019.sql');
 assert.match(sql,/create unique index catalogo_identita/);assert.match(sql,/create unique index edizione_identita/);assert.match(sql,/create trigger direttore_edizione/);assert.match(sql,/create trigger direttore_allievo/);
 assert.match(sql,/select direttore_id into direttore.*for update/);assert.match(sql,/create function public\.firma_brevetto/);
 const m=read('app/gestionale/moduli/[modulo]/page.tsx');assert.match(m,/lockedVersion&&f.name!=='stato'/);assert.match(m,/!lockedVersion&&<RemoveRecord/);
 const f=read('app/gestionale/corsi/[id]/stampe/route.ts');assert.match(f,/tutteLePagine/);assert.match(f,/readCourseChunks/);assert.match(f,/Registro incompleto/);assert.match(f,/Cache-Control':'private, no-store'/);
 const l=read('components/LessonComposer.tsx');assert.match(l,/Sposta modulo in alto/);assert.match(l,/Sposta modulo in basso/);assert.match(l,/data-dirty-track/);
});

test('F4A: vista corsi validata, conteggio effettivo senza capienza e filtri conservati',()=>{
 assert.equal(h.courseListView(undefined),'schede');assert.equal(h.courseListView('tabella'),'tabella');assert.equal(h.courseListView('elenco'),'schede');
 assert.equal(h.courseCapacity(0,15),0);assert.equal(h.courseCapacity(5,15),33);assert.equal(h.courseCapacity(20,15),100);assert.equal(h.courseCapacity(null,15),null);assert.equal(h.courseCapacity(3,0),null);
 const s=read('app/gestionale/corsi/page.tsx');assert.match(s,/vista_corsi:view/);assert.match(s,/params\.set\('vista_corsi',mode\)/);assert.match(s,/name="vista_corsi" value=\{view\}/);assert.match(s,/enrollmentError\?'—':n/);assert.doesNotMatch(s,/massimo_partecipanti|courseCapacity|<progress/);assert.match(s,/aria-label="Vista corsi"/);
 const detail=read('app/gestionale/corsi/[id]/page.tsx');assert.match(detail,/Prossime lezioni/);assert.match(detail,/lessonError\?<Alert/);assert.match(detail,/Date.parse\(l.inizio\)>=Date.now\(\)/);
});

test('F4A: icone didattiche distinte e accesso diretto alle iscrizioni',()=>{
 assert.deepEqual(['ARA','APNEA','NUOTO_LIBERO','altro'].map(h.courseDisciplineIcon),['ara','apnea','nuoto','course']);
 const s=read('app/gestionale/corsi/page.tsx');assert.match(s,/courseDisciplineIcon\(e.corsi\?\.tipo\)/);assert.match(s,/href=\{href\+'\?tab=allievi'\}/);assert.match(s,/const pageHref=\(page:number\)=>base\+/);
});

test('Riserva Fase 1: proposta solo per adesioni compatibili e requisiti verificabili',()=>{
 const base={eligible:false,membership:'attiva',hasValidCard:false,isDirector:false,alreadyEnrolled:false};
 assert.equal(h.canReserveCourseStudent(base),true);
 assert.equal(h.canReserveCourseStudent({...base,membership:'da_perfezionare'}),true);
 assert.equal(h.canReserveCourseStudent({...base,membership:null}),true);
 for(const invalid of [{eligible:true},{membership:'respinta'},{isDirector:true},{assignedToEdition:true},{isInstructor:true},{alreadyEnrolled:true},{unavailable:true}]){
  assert.equal(h.canReserveCourseStudent({...base,...invalid}),false,JSON.stringify(invalid));
 }
});
test('Riserva Fase 1: conferma esplicita, inserimento non operativo, nessuna RPC, errori fail closed',async()=>{
 let eligible=false,qualified=false,assigned=false,membership='attiva',editionState='programmato',director=ed,membershipError=null,writeError=null;
 const writes=[];
 const db={from:table=>{
  if(table==='edizioni_corsi')return chain({stagione_id:season,stato:editionState,direttore_id:director});
  if(table==='qualifiche_istruttori')return chain(qualified?[{id:person}]:[]);
  if(table==='assegnazioni_istruttori')return chain(assigned?[{id:person}]:[]);
  if(table==='gest_soci_iscrivibili')return chain(eligible?[{persona_id:person}]:[]);
  if(table==='adesioni'){const rows=membership?[{id:person,stato:membership}]:[];const q=chain(rows);q.limit=async()=>({data:rows,error:membershipError});return q;}
  if(table==='iscrizioni_corsi')return {insert:async row=>{writes.push(row);return {error:writeError};}};
  throw Error('Tabella mock non prevista '+table);
 },rpc:async()=>{throw Error('RPC non consentita nel percorso riserva');}};
 const a=actions(db),f=form({edizione_id:ed,persona_id:person,stato:'in_attesa'});
 assert.match((await a.addEnrollment(f)).error,/esplicitamente/);
 f.set('riserva_tesseramento','on');director=person;
 assert.match((await a.addEnrollment(f)).error,/responsabile/);director=ed;
 assigned=true;assert.match((await a.addEnrollment(f)).error,/stessa edizione/);assigned=false;
 qualified=true;assert.match((await a.addEnrollment(f)).error,/deroga istruttore/);qualified=false;
 membership='respinta';assert.match((await a.addEnrollment(f)).error,/adesione/i);membership='attiva';
 membershipError={code:'08006'};assert.match((await a.addEnrollment(f)).error,/non verificabile/);membershipError=null;
 eligible=true; // La tessera valida non esclude una riserva per altri requisiti.
 editionState='annullato';assert.match((await a.addEnrollment(f)).error,/non è operativo/);editionState='programmato';
 assert.equal(writes.length,0);
 assert.deepEqual(await a.addEnrollment(f),{next:h.courseViewHref(ed,'allievi','riserva_registrata')});
 assert.equal(writes.length,1);assert.equal(writes[0].edizione_id,ed);assert.equal(writes[0].persona_id,person);assert.equal(writes[0].stato,'in_attesa');
 assert.ok(Number.isFinite(Date.parse(writes[0].riserva_autorizzata_il)));
 membership=null;assert.deepEqual(await a.addEnrollment(f),{next:h.courseViewHref(ed,'allievi','riserva_registrata')});assert.equal(writes.length,2);assert.equal(writes[1].stato,'in_attesa');
 writeError={code:'23505'};assert.match((await a.addEnrollment(f)).error,/già presente/);
});
test('Riserva Fase 1: cambio di stato non può promuovere o concludere la riserva',async()=>{
 let writes=0;const db={from:table=>{
  if(table==='edizioni_corsi')return chain({stagione_id:season,stato:'attivo'});
  if(table==='gest_idoneita_riserva')return chain({esito:{stato:'con_riserva'}});
 if(table==='iscrizioni_corsi'){const q=chain({persona_id:person,stato:'in_attesa',riserva_autorizzata_il:new Date().toISOString()});q.update=()=>{writes++;throw Error('Aggiornamento non autorizzato');};return q;}
  throw Error('Tabella mock non prevista '+table);
 }};
 const a=actions(db),f=form({edizione_id:ed,iscrizione_id:person,stato_atteso:'in_attesa',stato:'iscritto'});
 assert.match((await a.updateEnrollment(f)).error,/non sono ancora verificati/);
 f.set('stato','concluso');assert.match((await a.updateEnrollment(f)).error,/non consentita/);
 assert.equal(writes,0);
});
