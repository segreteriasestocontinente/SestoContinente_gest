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
const course=load('lib/course-tools.ts'),event=load('lib/event-ui.ts',{'./course-tools':course}),doc=load('lib/document-ui.ts'),pages=load('lib/pagine.ts');
const id='11111111-1111-4111-8111-111111111111';
function form(entries){const f=new FormData();for(const [k,v] of Object.entries(entries))f.set(k,v);return f;}
test('Eventi: cinque viste, filtri ammessi e occupazione non inventata',()=>{
 assert.equal(event.eventTabs.length,5);assert.equal(event.eventTab('ignoto'),'informazioni');
 assert.equal(event.eventPeriod('passati'),'passati');assert.equal(event.eventState('annullato'),'annullato');
 assert.deepEqual(event.occupancy(10,3),{occupied:7,free:3,percent:70});
 for(const value of [null,undefined,-1,11,NaN])assert.equal(event.occupancy(10,value),null);
 assert.match(event.eventReturn(form({origine:'scheda',tab:'approvazioni'}),id,'ok'),/tab=approvazioni&msg=ok/);
 assert.equal(event.eventReturn(form({origine:'https://example.com'}),id,'ok'),'/gestione-eventi?msg=ok');
});
test('Eventi: salvataggio tramite RPC, errori inline e ritorno contestuale',async()=>{
 const calls=[];let error={code:'P3416'};
 const a=load('app/area-soci/actions.ts',{'@/lib/event-ui':event,'@/lib/security':{requireUser:async()=>({supabase:{rpc:async(...args)=>{calls.push(args);return {data:id,error};}}})},'next/cache':{revalidatePath:()=>{}},'next/navigation':{redirect:href=>{throw Error('REDIRECT '+href);}}});
 const f=form({id,titolo:'Evento',destinazione:'Luogo',descrizione:'Descrizione',dal:'2027-01-01',al:'2027-01-02',costo:'15.00',posti:'10',origine:'scheda',tab:'informazioni'});
 assert.match((await a.saveEvent(f)).error,/Riapri/);assert.equal(calls.length,0);
 const snapshot={id,titolo:'Evento iniziale',stato:'aperto',posti:12};
 f.set('snapshot_evento',JSON.stringify(snapshot));
 assert.match((await a.saveEvent(f)).error,/Capienza/);assert.equal(calls[0][0],'area_soci_salva_evento_cas');
 assert.deepEqual(calls[0][1].p_atteso,snapshot);
 error={code:'P3810'};assert.match((await a.saveEvent(f)).error,/altro operatore/);
 f.set('stato','annullato');assert.match((await a.saveEvent(f)).error,/conferma/);assert.equal(calls.length,2);
 f.set('conferma','on');error=null;await assert.rejects(a.saveEvent(f),/REDIRECT.*tab=informazioni&msg=ok/);
 f.delete('id');f.delete('snapshot_evento');f.set('stato','aperto');error={code:'P3416'};
 assert.match((await a.saveEvent(f)).error,/Capienza/);assert.equal(calls.at(-1)[0],'area_soci_salva_evento');
});
test('Eventi: permessi e lock delle iscrizioni, filtri richieste e storico',()=>{
 const s=read('supabase/migrations/20261117223000_area_soci_eventi.sql');
 assert.match(s,/eventi_soci_una_prenotazione/);assert.match(s,/WHERE id=p_evento FOR UPDATE/);assert.match(s,/stato IN \('in_attesa','approvata'\)/);
 assert.match(s,/revisione_prenotazioni=revisione_prenotazioni\+1/);
 const page=read('app/gestione-eventi/page.tsx');assert.match(page,/eventi_soci_iscrizioni!inner/);assert.match(page,/if\(!staff\)query=query.eq\('responsabile_id',user.id\)/);
 const detail=read('app/gestione-eventi/[id]/page.tsx');assert.match(detail,/if\(!staff\)query=query.eq\('responsabile_id',user.id\)/);assert.match(detail,/area_soci_partecipanti/);assert.match(detail,/requireEventManager/);
});
test('Documenti: ambito e destinatari prudenti, nessuna visibilità pubblica',()=>{
 const base={ambito:'associazione',visibilita:'staff',utente:'',persona:'',edizione:'',versione:'',isAdmin:false};
 assert.equal(doc.checkDocumentDestination(base),true);
 assert.equal(doc.checkDocumentDestination({...base,visibilita:'soci'}),false);
 assert.equal(doc.checkDocumentDestination({...base,visibilita:'soci',isAdmin:true}),true);
 assert.equal(doc.checkDocumentDestination({...base,visibilita:'soci',isAdmin:true,utente:id}),false);
 assert.equal(doc.checkDocumentDestination({...base,ambito:'personale'}),false);
 assert.equal(doc.checkDocumentDestination({...base,ambito:'personale',utente:id}),true);
 assert.equal(doc.checkDocumentDestination({...base,ambito:'amministrativo',visibilita:'soci',isAdmin:true}),false);
 assert.equal(doc.checkDocumentDestination({...base,ambito:'didattica',visibilita:'soci',versione:id}),false);
 assert.equal(doc.checkDocumentDestination({...base,ambito:'didattica',visibilita:'soci',edizione:id}),true);
 assert.match(doc.documentAudience('personale','staff',true),/account intestatario/);
 assert.equal(doc.archiveUploadLimit,3*1024*1024);
});
test('Documenti: accesso privato invariato e upload contestuale',()=>{
 const s=read('app/documenti/actions.ts'),r=read('app/documenti/[id]/route.ts'),p=read('app/documenti/page.tsx');
 assert.match(s,/checkDocumentDestination/);assert.match(s,/realMime/);assert.match(s,/annulla_upload_documento/);
 assert.match(r,/requireUser/);const health=read('app/area-personale/certificato/documento/[id]/route.ts');
 assert.match(health,/legge_certificato/);assert.ok(health.includes('classified.error||authorized.error||classified.data!==true||authorized.data!==true'));
 assert.match(r,/gest_elenco_documenti/);assert.match(r,/documento_sanitario/);assert.doesNotMatch(r,/createAuthAdmin/);assert.match(r,/createSignedUrl\(doc.percorso_storage,60/);
 assert.match(r,/private, no-store/);assert.match(p,/DocumentDestination/);assert.match(p,/visibilita/);assert.match(p,/count:'exact'/);
});
test('Consiglio: quorum e adesioni conservano RPC, originali e versioni',()=>{
 const s=read('app/organi-sociali/page.tsx'),a=read('app/organi-sociali/actions.ts');
 assert.match(s,/Votazione non configurata/);assert.match(s,/BoardAdmissions/);assert.match(s,/aria-current/);assert.match(s,/requireBoard/);assert.match(s,/Consiglio d'Amministrazione/);
 assert.match(a,/prepara_verbale_cda/);assert.match(a,/approva_versione_cda/);assert.match(a,/finalizza_verbale_cda/);assert.match(a,/upsert:false/);
 const sql=read('supabase/migrations/20261116100800_v12_sicurezza_organi_didattica_import.sql');
 assert.match(sql,/where id=p_verbale for update/);assert.match(sql,/on conflict do nothing/);assert.match(sql,/Adesioni non valide o duplicate/);
 const next=read('supabase/migrations/20261125223000_patch_0019.sql');
 assert.match(next,/cda_letture/);assert.match(next,/sostituisci_verbale/);
});


test('F5: icone documentali e dimensioni senza inventare metadati',()=>{
 assert.equal(doc.documentFileKind('application/pdf').icon,'file-pdf');assert.equal(doc.documentFileKind('image/png').icon,'file-image');assert.equal(doc.documentFileKind('application/vnd.openxmlformats-officedocument.wordprocessingml.document').icon,'file-word');assert.equal(doc.documentFileKind('text/csv').icon,'file-sheet');assert.equal(doc.documentFileKind(null).icon,'document');
 assert.equal(doc.documentSize(null),'Non disponibile');assert.equal(doc.documentSize(-1),'Non disponibile');assert.equal(doc.documentSize(0),'0 B');assert.equal(doc.documentSize(1025),'2 KB');assert.equal(doc.documentSize(1572864),'1,5 MB');
 const d=read('app/documenti/page.tsx');assert.match(d,/documentFileKind\(d.mime\)/);assert.match(d,/documentSize\(d.dimensione_bytes\)/);assert.match(d,/isAdmin&&<>/);assert.match(d,/prefetch=\{false\}/);
 const b=read('app/organi-sociali/page.tsx');assert.match(b,/sc-board-overview/);assert.match(b,/!progressError&&progress&&Number\(progress.totali\)>0/);assert.match(b,/Number\(progress.approvati\)<=Number\(progress.totali\)/);assert.match(b,/!precedenti.has\(v.id\)/);assert.match(b,/isStaff&&<ButtonLink href="\?tab=sedute"/);
 const e=read('app/gestione-eventi/page.tsx');assert.match(e,/Le richieste in attesa sono già incluse nei posti riservati/);assert.match(e,/o.occupied/);assert.match(e,/o.free/);assert.match(e,/e.stato!=='aperto'\|\|e.dal<today/);
});
