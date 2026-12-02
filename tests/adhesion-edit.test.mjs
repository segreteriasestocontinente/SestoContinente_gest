import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readAdhesionSnapshot,parseAdhesionSnapshot,validateAdhesionEdit,createdMemberHref} from '../lib/adhesion-edit.ts';
const ids=['1','2','3','4','5','6'].map(n=>`10000000-0000-4000-8000-00000000000${n}`);
const [id,person,season,verbale,other,otherSeason]=ids;
const row={id,persona_id:person,stagione_id:season,stato:'da_perfezionare',verbale_cda_id:verbale,note:null,data_approvazione:null,revisione_sempl:1};
const changes={persona_id:person,stagione_id:season,stato:'attiva',verbale_cda_id:verbale,note:'Nuova nota'};
const check=(patch={},actual=row,snapshot=JSON.stringify(row))=>validateAdhesionEdit(id,snapshot,actual,{...changes,...patch});
test('valid ordinary edit returns unchanged structural keys and reference',()=>{assert.deepEqual(check(),{ok:true,expected:row,verbale});});
test('cannot reassign person',()=>assert.equal(check({persona_id:other}).ok,false));
test('cannot reassign season',()=>assert.equal(check({stagione_id:otherSeason}).ok,false));
test('cannot replace an existing minutes reference',()=>assert.equal(check({verbale_cda_id:other}).ok,false));
test('empty minutes input preserves existing link',()=>assert.equal(check({verbale_cda_id:null}).verbale,verbale));
test('new minutes reference allowed only for a currently unlinked adhesion (DB approval check remains external)',()=>{const current={...row,verbale_cda_id:null};assert.equal(check({verbale_cda_id:other},current,JSON.stringify(current)).verbale,other);});
test('reject malformed minutes reference',()=>assert.equal(check({verbale_cda_id:'bogus'}).ok,false));
test('reject missing, malformed, oversized and partial snapshots',()=>{for(const bad of [null,'','{',JSON.stringify({id}),'x'.repeat(262145)])assert.equal(parseAdhesionSnapshot(bad),null);});
test('reject unknown state and absent nullable fields',()=>{assert.equal(readAdhesionSnapshot({...row,stato:'fake'}),null);assert.equal(readAdhesionSnapshot({...row,note:undefined}),null);});
test('fail closed when DB row unavailable or different',()=>{assert.equal(check({},null).ok,false);assert.equal(check({}, {...row,id:other}).ok,false);});
test('reject stale state',()=>assert.equal(check({}, {...row,stato:'attiva'}).ok,false));
test('reject stale note even when null becomes empty',()=>assert.equal(check({}, {...row,note:''}).ok,false));
test('reject stale minutes reference',()=>assert.equal(check({}, {...row,verbale_cda_id:other}).ok,false));
test('reject stale approval date',()=>assert.equal(check({}, {...row,data_approvazione:'2026-12-01'}).ok,false));
test('reject snapshot of a different resource',()=>assert.equal(check({},row,JSON.stringify({...row,id:other})).ok,false));
test('destination derived from persisted ID',()=>assert.equal(createdMemberHref({id:person}),`/gestionale/soci/${person}?tab=adesioni&msg=elemento_salvato`));
test('destination rejects missing/malformed/path injection IDs',()=>{for(const v of [null,{},[],{id:'../utenti'},{id:1},{id:'https://example.com'}])assert.equal(createdMemberHref(v),null);});

test('revision is mandatory and monotonic CAS detects ABA',()=>{for(const r of [undefined,null,0,-1,'1',2147483648])assert.equal(readAdhesionSnapshot({...row,revisione_sempl:r}),null);assert.equal(check({}, {...row,revisione_sempl:3}).ok,false);});

test('new person may stop at identity or continue to membership, using only persisted ID',()=>{for(const tab of ['anagrafica','adesioni'])assert.equal(createdMemberHref({id:person},tab),`/gestionale/soci/${person}?tab=${tab}&msg=elemento_salvato`);for(const tab of [null,'','../admin','https://example.com'])assert.equal(createdMemberHref({id:person},tab),null);});
