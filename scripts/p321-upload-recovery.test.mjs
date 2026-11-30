import test from 'node:test';
import assert from 'node:assert/strict';
import {medicalUploadReady} from '../lib/medical-upload-recovery.ts';
const bytes=Buffer.from('%PDF-QA');
test('interruption before upload and same-byte retry',async()=>{
 let object=null;
 const download=async()=>({error:object?null:'not found',data:object});
 assert.equal(await medicalUploadReady(bytes,async()=>{throw Error('offline')},download),false);
 assert.equal(await medicalUploadReady(bytes,async()=>{object=new Blob([bytes]);return {error:null}},download),true);
 assert.equal(await medicalUploadReady(bytes,async()=>({error:'already exists'}),download),true);
});
test('response lost after successful upload; mismatched bytes never accepted',async()=>{
 assert.equal(await medicalUploadReady(bytes,async()=>{throw Error('response lost')},async()=>({error:null,data:new Blob([bytes])})),true);
 assert.equal(await medicalUploadReady(bytes,async()=>({error:'exists'}),async()=>({error:null,data:new Blob(['different'])})),false);
 assert.equal(await medicalUploadReady(bytes,async()=>({error:'network'}),async()=>{throw Error('offline')}),false);
});
test('two competing uploads, one object, both safe',async()=>{
 let object=null;
 const upload=async()=>{if(object)return {error:'exists'};object=new Blob([bytes]);return {error:null}};
 const download=async()=>({error:null,data:object});
 assert.deepEqual(await Promise.all([medicalUploadReady(bytes,upload,download),medicalUploadReady(bytes,upload,download)]),[true,true]);
});
