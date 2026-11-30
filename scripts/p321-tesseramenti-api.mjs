import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL,anon=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,service=process.env.SUPABASE_SERVICE_ROLE_KEY;
assert.ok(process.env.QA_ISOLATED_ENV==='true'&&process.env.MEMBER_QA_LOCAL_ONLY==='1'&&url&&['localhost','127.0.0.1'].includes(new URL(url).hostname)&&anon&&service);
const client=key=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}}),db=client(service),guest=client(anon);
const ok=async q=>{const r=await q;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data};
const denied=async q=>{const r=await q;assert.ok(r.error||Array.isArray(r.data)&&r.data.length===0,JSON.stringify(r.data));};
const roles=['amministratore','segreteria','istruttore','socio','tutore','consigliere_cda'];
const accounts={};for(const role of roles){
 const email='tess-'+randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID();
 const {user}=await ok(db.auth.admin.createUser({email,password,email_confirm:true}));const person=randomUUID();
 await ok(db.from('ruoli_utente').insert({utente_id:user.id,ruolo:role}));
 await ok(db.from('persone').insert({id:person,nome:'QA',cognome:role+' '+person}));
 await ok(db.from('collegamenti_persone').insert({utente_id:user.id,persona_id:person,relazione:role==='tutore'?'tutore':'titolare'}));
 const api=client(anon);await ok(api.auth.signInWithPassword({email,password}));accounts[role]={api,user:user.id,person};
}
const admin=accounts.amministratore,sec=accounts.segreteria,member=accounts.socio;
const season=await ok(db.from('stagioni').insert({nome:'QA TESS '+randomUUID(),dal:'2026-01-01',al:'2028-12-31',attiva:false}).select('id').single());
const adhesion=async person=>ok(db.from('adesioni').insert({persona_id:person,stagione_id:season.id,stato:'da_perfezionare'}).select('id').single());
const a=await adhesion(member.person),b=await adhesion(admin.person);
const issuer=await ok(admin.api.from('enti_tesseramento_p321').insert({nome:'QA Ente '+randomUUID(),ambito_numero:'globale',numero_obbligatorio:true,numero_case_sensitive:false,regola_scadenza:'manuale'}).select('id,nome').single());
await denied(sec.api.from('enti_tesseramento_p321').insert({nome:'Unauthorized',ambito_numero:'globale',numero_obbligatorio:true,numero_case_sensitive:false,regola_scadenza:'manuale'}).select('id'));
const payload={adesione_id:a.id,ente:issuer.nome,numero_tessera:'00125',scade_il:'2028-12-31',stato:'attiva'};
const row={richiesta_id:randomUUID(),adesione_id:a.id,numero:'00125',emessa:null,scade:'2028-12-31',stato:'attiva',note:null};
const register=(api,rows)=>api.rpc('registra_tesseramenti_p321',{p_ente:issuer.id,p_righe:rows});
await denied(admin.api.from('tesseramenti').insert(payload).select('id'));
await denied(register(admin.api,[{...row,numero:null}]));
await denied(register(member.api,[row]));
const race=await Promise.all([register(admin.api,[row]),register(sec.api,[{...row,richiesta_id:randomUUID()}])]);
assert.equal(race.filter(r=>!r.error).length,1);assert.equal(race.filter(r=>r.error?.code==='23505').length,1);
const id=race.find(r=>!r.error).data[0];
const t=await ok(db.from('tesseramenti').select('*').eq('id',id).single());
assert.equal(t.numero_tessera,'00125');assert.equal(t.revisione,1);
if(!race[0].error){assert.deepEqual(await ok(register(admin.api,[row])),[id]);await denied(register(admin.api,[{...row,numero:'changed'}]));}
await denied(register(admin.api,[{...row,richiesta_id:randomUUID(),adesione_id:b.id}]));
const c=await adhesion(sec.person);
await denied(register(admin.api,[{...row,richiesta_id:randomUUID(),adesione_id:b.id,numero:'00999'},{...row,richiesta_id:randomUUID(),adesione_id:c.id,numero:'00125'}]));
assert.equal((await ok(db.from('tesseramenti').select('id').eq('adesione_id',b.id))).length,0);
await denied(admin.api.from('adesioni').update({persona_id:accounts.istruttore.person}).eq('id',a.id).select('id'));
const args={p_id:id,p_revisione:1,p_adesione:a.id,p_ente:t.ente,p_numero:'00126',p_emessa:null,p_scade:'2028-12-31',p_stato:'attiva',p_note:null};
for(const x of [guest,...roles.filter(r=>!['amministratore','segreteria'].includes(r)).map(r=>accounts[r].api)]){
 await denied(x.rpc('aggiorna_tesseramento_p321',args));
 await denied(x.from('tesseramenti').insert({...payload,ente:'Unauthorized'}).select('id'));
}
for(const x of [admin.api,sec.api]){
 await denied(x.from('tesseramenti').update({adesione_id:b.id}).eq('id',id).select('id'));
 await denied(x.rpc('aggiorna_tesseramento_p321',{...args,p_adesione:b.id}));
 await denied(x.rpc('aggiorna_tesseramento_p321',{...args,p_ente:'Other'}));
}
const edits=await Promise.all([admin.api.rpc('aggiorna_tesseramento_p321',args),sec.api.rpc('aggiorna_tesseramento_p321',{...args,p_numero:'00127'})]);
assert.equal(edits.filter(r=>!r.error).length,1);assert.equal(edits.filter(r=>r.error?.code==='P3701').length,1);
const now=await ok(db.from('tesseramenti').select('revisione').eq('id',id).single());assert.equal(now.revisione,2);
const history=await ok(admin.api.from('tesseramenti_revisioni').select('dati,revisione').eq('tessera_id',id));assert.equal(history.length,1);assert.equal(history[0].dati.numero_tessera,'00125');
await denied(sec.api.from('tesseramenti_revisioni').update({dati:{}}).eq('tessera_id',id).select('id'));
await denied(member.api.from('tesseramenti_revisioni').select('id').eq('tessera_id',id));
assert.equal((await ok(member.api.from('tesseramenti').select('id').eq('id',id))).length,1);
assert.equal((await ok(accounts.istruttore.api.from('tesseramenti').select('id').eq('id',id))).length,0);
const renewed=await ok(admin.api.rpc('rinnova_tesseramento_p321',{p_id:id,p_revisione:2,p_adesione:a.id,p_ente:t.ente,p_numero:'00128',p_emessa:'2026-01-01',p_scade:'2029-12-31',p_note:null}));assert.equal(renewed,id);
const revisions=await ok(admin.api.from('tesseramenti_revisioni').select('tipo,revisione').eq('tessera_id',id).order('revisione'));assert.deepEqual(revisions.map(x=>x.tipo),['rettifica','rinnovo']);
await denied(admin.api.from('enti_tesseramento_p321').update({ambito_numero:'non_univoco'}).eq('id',issuer.id).select('id'));
for(const x of [guest,...Object.values(accounts).map(a=>a.api)])await denied(x.rpc('genera_promemoria_tessere'));
console.log('PASS TESS: issuer policy, atomic batch rollback, direct API ACL, immutable parent, revision race, renewal history, reminder ACL');
