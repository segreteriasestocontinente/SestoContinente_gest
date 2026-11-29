import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL,anon=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,service=process.env.SUPABASE_SERVICE_ROLE_KEY;
if(process.env.MEMBER_QA_LOCAL_ONLY!=='1'||!url||!['localhost','127.0.0.1'].includes(new URL(url).hostname)||!anon||!service)throw Error('Local QA only');
const client=key=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}}),db=client(service),guest=client(anon),password='LocalQA-'+randomUUID(),run=randomUUID().slice(0,8);
const ok=async q=>{const {data,error}=await q;if(error)throw Error(error.code+' '+error.message);return data;};
const denied=async(q,label)=>{const r=await q;assert.ok(r.error&&['42501','PGRST202','PGRST205'].includes(r.error.code),label+' '+JSON.stringify(r.error));console.log('PASS '+label);};
const noRows=async(q,label)=>{const r=await q;assert.ok((!r.error&&Array.isArray(r.data)&&r.data.length===0)||r.error?.code==='42501',label);console.log('PASS '+label);};
const roles=['amministratore','segreteria','istruttore','socio','tutore','consigliere_cda'];
const accounts=[];
for(const role of roles){
 const email='minpriv-'+run+'-'+role+'@example.invalid';
 const {user}=await ok(db.auth.admin.createUser({email,password,email_confirm:true}));
 const person=randomUUID();
 await ok(db.from('ruoli_utente').insert({utente_id:user.id,ruolo:role}));
 await ok(db.from('persone').insert({id:person,nome:'QA',cognome:role+' '+run}));
 await ok(db.from('collegamenti_persone').insert({utente_id:user.id,persona_id:person,relazione:role==='tutore'?'tutore':'titolare'}));
 const api=client(anon);await ok(api.auth.signInWithPassword({email,password}));accounts.push({role,api,person,user:user.id});
}
const alien=randomUUID();await ok(db.from('persone').insert({id:alien,nome:'Estraneo',cognome:'QA '+run}));
for(const table of ['persone','richieste','pagamenti','documenti','certificati_medici','ruoli_utente','contatti_emergenza']){
 await denied(guest.from(table).select('*').limit(1),'anon '+table+' read denied');
}
await denied(guest.rpc('is_board'),'anon CdA helper denied');
for(const a of accounts){
 const own=await ok(a.api.from('persone').select('id').eq('id',a.person));assert.equal(own.length,1,a.role+' own profile');
 console.log('PASS '+a.role+' own profile readable');
 const staff=['amministratore','segreteria'].includes(a.role);
 if(staff){
  assert.equal((await ok(a.api.from('persone').select('id').eq('id',alien))).length,1);
  const created=await ok(a.api.from('persone').insert({nome:'QA staff',cognome:a.role+' '+run,data_nascita:'1980-01-01'}).select('id').single());assert.ok(created.id);
  console.log('PASS '+a.role+' legitimate person create');
 }else{
  await noRows(a.api.from('persone').select('id').eq('id',alien),a.role+' unrelated profile hidden');
  await denied(a.api.from('persone').insert({nome:'QA denied',cognome:run+' '+a.role,data_nascita:'1980-01-01'}),a.role+' staff insert denied');
  await noRows(a.api.from('contatti_emergenza').select('persona_id').eq('persona_id',alien),a.role+' unrelated contact hidden');
 }
 await ok(a.api.from('contatti_emergenza').upsert({persona_id:a.person,nominativo:'QA',telefono:'00000000'},{onConflict:'persona_id'}));
 console.log('PASS '+a.role+' own emergency contact write');
 await denied(a.api.from('pagamenti').insert({persona_id:a.person,importo:1,data_pagamento:'2026-01-01',metodo:'contanti'}),a.role+' direct payment denied');
 await denied(a.api.rpc('riserva_documento_verificato_p0',{p_attore:a.user,p_dati:{}}),a.role+' server-only reservation denied');
 await denied(a.api.from('documenti').insert({nome:'QA',categoria:'Altro',ambito:'personale',visibilita:'proprietario',utente_id:a.user,percorso_storage:a.user+'/qa.pdf',mime:'application/pdf',dimensione_bytes:5,caricato_da:a.user}),a.role+' direct document insert denied');
}
// Payment RPC must work for staff after revoking direct table writes.
const member=accounts.find(a=>a.role==='socio'),admin=accounts.find(a=>a.role==='amministratore'),secretary=accounts.find(a=>a.role==='segreteria');
const season=(await ok(db.from('stagioni').select('id').eq('attiva',true).single())).id;
const quota=(await ok(db.from('quote_associative').insert({persona_id:member.person,stagione_id:season,importo_dovuto:100}).select('id').single())).id;
const payload={p_persona:member.person,p_quota:quota,p_addebito:null,p_importo:20,p_data:new Date().toISOString().slice(0,10),p_metodo:'contanti',p_riferimento:'QA ACL',p_note:'',p_richiesta_id:randomUUID()};
const first=await ok(admin.api.rpc('registra_pagamento_guidato',payload));assert.ok(first);
assert.equal(await ok(admin.api.rpc('registra_pagamento_guidato',payload)),first);
console.log('PASS admin guided payment and idempotent retry');
const second=await ok(secretary.api.rpc('registra_pagamento_guidato',{...payload,p_importo:15,p_richiesta_id:randomUUID()}));assert.ok(second&&second!==first);
console.log('PASS secretary legitimate guided payment');
for(const a of accounts.filter(x=>!['amministratore','segreteria'].includes(x.role))){
 await denied(a.api.rpc('registra_pagamento_guidato',{...payload,p_richiesta_id:randomUUID()}),a.role+' guided staff payment denied');
}
assert.equal((await ok(member.api.from('pagamenti').select('id').eq('quota_id',quota))).length,2);
console.log('PASS member sees own two legitimate payments');
for(const a of accounts.filter(x=>['istruttore','tutore','consigliere_cda'].includes(x.role)))await noRows(a.api.from('pagamenti').select('id').eq('quota_id',quota),a.role+' foreign payments hidden');
console.log('PASS six-role API privilege matrix; full workflows also exercised by existing E2E suite');
