import test from 'node:test';
import assert from 'node:assert/strict';
import {cdaReservation} from '../lib/cda-upload-recovery.ts';
import {medicalUploadReady} from '../lib/medical-upload-recovery.ts';
const actor='10000000-0000-4000-8000-000000000001',target='20000000-0000-4000-8000-000000000001';
const info={data:'2026-01-01',oggetto:'QA',tipo:'Misto'},bytes=Buffer.from('QA Word');
test('AUD-023 deterministic reservation and scoped identity',()=>{
 const r=cdaReservation(actor,'nuovo','','',info,bytes);
 assert.deepEqual(cdaReservation(actor,'nuovo','','',info,bytes),r);
 assert.notEqual(cdaReservation(target,'nuovo','','',info,bytes).id,r.id);
 assert.notEqual(cdaReservation(actor,'nuovo','','',{...info,oggetto:'Altro'},bytes).id,r.id);
 const edit=cdaReservation(actor,'modifica',target,target+'/bozza.docx',info,bytes);
 assert.equal(edit.verbale_id,target);assert.ok(edit.percorso_docx.startsWith(target+'/revisione-'));
 assert.notEqual(cdaReservation(actor,'modifica',target,target+'/revisione-old.docx',info,bytes).id,edit.id);
});
test('AUD-023 retry three immutable objects after interruption, no overwrite',async()=>{
 const objects=new Map(),files=['word','preview','final'];
 const upload=async(path,data)=>{if(objects.has(path))return {error:'duplicate'};objects.set(path,new Blob([data]));return {error:null};};
 const download=async path=>({error:objects.has(path)?null:'missing',data:objects.get(path)??null});
 for(const path of files.slice(0,1))assert.equal(await medicalUploadReady(bytes,()=>upload(path,bytes),()=>download(path)),true);
 for(const path of files)assert.equal(await medicalUploadReady(bytes,()=>upload(path,bytes),()=>download(path)),true);
 assert.equal(objects.size,3);
 assert.equal(await medicalUploadReady(Buffer.from('different'),()=>upload('word',bytes),()=>download('word')),false);
});
