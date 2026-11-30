import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {convertVerbaleDocx} from '../lib/cda-pdf.ts';
import {medicalUploadReady} from '../lib/medical-upload-recovery.ts';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL,anon=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,service=process.env.SUPABASE_SERVICE_ROLE_KEY;
assert.ok(process.env.QA_ISOLATED_ENV==='true'&&process.env.MEMBER_QA_LOCAL_ONLY==='1'&&url&&['localhost','127.0.0.1'].includes(new URL(url).hostname)&&anon&&service);
const make=key=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}}),db=make(service);
const ok=async q=>{const r=await q;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data};
const fail=async(q,code)=>{const r=await q;assert.equal(r.error?.code,code,JSON.stringify(r));};
const create=async(table,fields)=>(await ok(db.from(table).insert(fields).select('id').single())).id;
const date=n=>{const d=new Date();d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const accounts={};for(const role of ['amministratore','segreteria','socio']){
 const email='p322-'+randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID();
 const {user}=await ok(db.auth.admin.createUser({email,password,email_confirm:true}));const person=await create('persone',{nome:'QA',cognome:role+' '+randomUUID()});
 await ok(db.from('ruoli_utente').insert({utente_id:user.id,ruolo:role}));
 await ok(db.from('collegamenti_persone').insert({utente_id:user.id,persona_id:person,relazione:'titolare'}));
 const api=make(anon);await ok(api.auth.signInWithPassword({email,password}));accounts[role]={api,person,user:user.id,email};
}
const admin=accounts.amministratore,staff=accounts.segreteria,member=accounts.socio;
const bad=await ok(staff.api.rpc('crea_anteprima_importazione',{p_tipo:'soci',p_base_documentale:true,p_righe:[{dati:{codice_fiscale:'AAAAAAAAAAAAAAAA',nome:'QA',cognome:'Errore'},errori:[]}]}));
await fail(staff.api.rpc('conferma_importazione',{p_batch:bad}),'22023');
assert.equal((await ok(db.from('importazioni_batch').select('stato').eq('id',bad).single())).stato,'anteprima');
console.log('PASS AUD-021 server rejects forged validation');
const cf='RSSMRA80A01H501U';
const person=await create('persone',{nome:'Mario',cognome:'Rossi',codice_fiscale:cf});
const season=await create('stagioni',{nome:'QA storico '+randomUUID(),dal:date(-120),al:date(-1),attiva:false});
const catalog=await create('corsi',{nome:'QA '+randomUUID(),tipo:'APNEA'});
const edition=await create('edizioni_corsi',{corso_id:catalog,stagione_id:season,nome:'QA '+randomUUID(),inizio:date(-100),fine:date(-80),stato:'concluso',direttore_id:admin.person});
await fail(staff.api.from('iscrizioni_corsi').insert({persona_id:person,edizione_id:edition,stato:'concluso',note:'Importazione storico corsi'}),'P3413');
const batch=await ok(staff.api.rpc('crea_anteprima_importazione',{p_tipo:'corsi',p_base_documentale:false,p_righe:[{dati:{codice_fiscale:cf,edizione_id:edition},errori:[]}]}));
const race=await Promise.all([staff.api.rpc('conferma_importazione',{p_batch:batch}),staff.api.rpc('conferma_importazione',{p_batch:batch})]);
assert.equal(race.filter(x=>!x.error).length,1);assert.equal((await ok(db.from('iscrizioni_corsi').select('stato').eq('edizione_id',edition).eq('persona_id',person).single())).stato,'concluso');
console.log('PASS AUD-020 historical import once, ordinary API denied');
const notice=await create('notifiche',{utente_id:member.user,tipo:'qa',riferimento:randomUUID(),titolo:'QA',messaggio:'QA'});
await fail(admin.api.from('notifiche').update({utente_id:admin.user}).eq('id',notice),'42501');
await ok(admin.api.from('notifiche').update({titolo:'QA modificata'}).eq('id',notice));
await ok(member.api.rpc('segna_notifica_letta',{p_id:notice}));
console.log('PASS AUD-024 immutable notification metadata; legitimate read');
const args={p_utente:member.user,p_email_attesa:member.email,p_persona:person,p_relazione:'tutore'};
await fail(staff.api.rpc('collega_account_uuid_p322',args),'42501');
await fail(admin.api.rpc('collega_account_uuid_p322',{...args,p_email_attesa:'different@example.invalid'}),'40001');
await ok(admin.api.rpc('collega_account_uuid_p322',args));
assert.equal((await ok(db.from('collegamenti_persone').select('utente_id').eq('utente_id',member.user).eq('persona_id',person))).length,1);
console.log('PASS AUD-025 stable account ID and stale email denied');
const child=await create('persone',{nome:'QA',cognome:'Minore',data_nascita:date(-3650)}),guardian=await create('persone',{nome:'QA',cognome:'Adulto',data_nascita:date(-15000)});
await fail(admin.api.from('relazioni_tutori').insert({minore_id:guardian,tutore_id:child,parentela:'Genitore'}),'23514');
await ok(admin.api.from('relazioni_tutori').insert({minore_id:child,tutore_id:guardian,parentela:'Genitore'}));
console.log('PASS AUD-026 legitimate family link; reversed ages denied');

const cdaId=randomUUID(),cdaKey=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-',''),cdaPath=cdaId+'/bozza.docx';
const reservation={id:cdaKey,verbale_id:cdaId,percorso_docx:cdaPath,operazione:'nuovo',creato_da:staff.user};
const resRace=await Promise.all([staff.api.from('cda_caricamenti_p322').insert(reservation),staff.api.from('cda_caricamenti_p322').insert(reservation)]);
assert.equal(resRace.filter(x=>!x.error).length,1);assert.equal(resRace.filter(x=>x.error?.code==='23505').length,1);
await fail(member.api.rpc('conferma_caricamento_cda_p322',{p_id:cdaKey}),'42501');
await fail(staff.api.rpc('conferma_caricamento_cda_p322',{p_id:cdaKey}),'22023');
await fail(admin.api.rpc('conferma_caricamento_cda_p322',{p_id:cdaKey}),'42501');
assert.equal((await ok(staff.api.from('cda_caricamenti_p322').select('concluso_il').eq('id',cdaKey).single())).concluso_il,null);
assert.equal((await ok(member.api.from('cda_caricamenti_p322').select('id').eq('id',cdaKey))).length,0);
console.log('PASS AUD-023 durable reservation, concurrency, premature finalization and unauthorized access');

const word=Buffer.from('UEsDBBQAAAAIAJpTfl3mdcR+0gAAAIsBAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbH2QvVLDMAzHX8XnlasVGBh6SToAKzD0BXSOkvjw11luad++Sls6cIVR+n/8ZLebQ/BqT4Vdip1+NI3e9O32mImVKJE7Pdea1wBsZwrIJmWKooypBKwylgky2i+cCJ6a5hlsipViXdWlQ/ftK42481W9HWR9oRTyrNXLxbiwOo05e2exig77OPyirK4EI8mzh2eX+UEMGu4SFuVvwDX3Ic8ubiD1iaW+YxAXfKcywJDsLkjS/F9z5840js7SLb+05ZIsMbs4BW9uSkAXf+6H83f3J1BLAwQUAAAACACaU35dXzOVUpUAAAAHAQAACwAAAF9yZWxzLy5yZWxzjc87DsIwDAbgq0Q+QJ0yMKCmXVi6Ii4QJW5T0TzkhNftycBAEQOjf//6LHfDw6/iRpyXGBS0jYSh70606lKD7JaURW2ErMCVkg6I2TjyOjcxUaibKbLXpY48Y9LmomfCnZR75E8DtqYYrQIebQvi/Ez0jx2naTF0jObqKZQfJ74aVdY8U1Fwj2zRvuOmsoB9h5sX+xdQSwMEFAAAAAgAmlN+XYMLEMKSAAAAwQAAABEAAAB3b3JkL2RvY3VtZW50LnhtbEWOQQ6CMBBFr9L0AAxi4oIAxhvoxn0pIzShnWY6it7eFhdu3uTnZX5+d377Vb2Qk6PQ60NV6/PQbe1E9ukxiMo6pHbr9SISW4BkF/QmVRQxZPcg9kZy5Bk24ikyWUzJhdmv0NT1CbxxQZfKkaZPubGAC2S4I49mRZUfBMVZUreLuh6bpuqg+ELeGXf+OuC/b/gCUEsBAhQDFAAAAAgAmlN+XeZ1xH7SAAAAiwEAABMAAAAAAAAAAAAAAIABAAAAAFtDb250ZW50X1R5cGVzXS54bWxQSwECFAMUAAAACACaU35dXzOVUpUAAAAHAQAACwAAAAAAAAAAAAAAgAEDAQAAX3JlbHMvLnJlbHNQSwECFAMUAAAACACaU35dgwsQwpIAAADBAAAAEQAAAAAAAAAAAAAAgAHBAQAAd29yZC9kb2N1bWVudC54bWxQSwUGAAAAAAMAAwC5AAAAggIAAAAA','base64');
const info={data:date(0),oggetto:'QA recupero '+randomUUID()};
const preview=await convertVerbaleDocx(word,{...info,bozza:true}),final=await convertVerbaleDocx(word,info);
assert.deepEqual(await convertVerbaleDocx(word,{...info,bozza:true}),preview);
assert.deepEqual(await convertVerbaleDocx(word,info),final);
const bucket=staff.api.storage.from('sesto-cda'),files=[
 {path:cdaPath,bytes:word,mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'},
 {path:cdaId+'/bozza.anteprima.pdf',bytes:preview,mime:'application/pdf'},
 {path:cdaId+'/bozza.deliberato.pdf',bytes:final,mime:'application/pdf'}
];
const put=f=>bucket.upload(f.path,f.bytes,{contentType:f.mime,upsert:false});
await ok(put(files[0]));
await fail(staff.api.rpc('conferma_caricamento_cda_p322',{p_id:cdaKey}),'22023');
for(const f of files)assert.equal(await medicalUploadReady(f.bytes,()=>put(f),()=>bucket.download(f.path)),true);
assert.equal(await medicalUploadReady(Buffer.from('different'),()=>put(files[0]),()=>bucket.download(cdaPath)),false);
await ok(staff.api.from('cda_verbali').insert({id:cdaId,data_consiglio:info.data,oggetto:info.oggetto,tipo:'Misto',percorso_docx:cdaPath,creato_da:staff.user}));
const confirmations=await Promise.all([staff.api.rpc('conferma_caricamento_cda_p322',{p_id:cdaKey}),staff.api.rpc('conferma_caricamento_cda_p322',{p_id:cdaKey})]);
assert.ok(confirmations.every(r=>!r.error),JSON.stringify(confirmations));
assert.ok((await ok(staff.api.from('cda_caricamenti_p322').select('concluso_il').eq('id',cdaKey).single())).concluso_il);
for(const f of files){const stored=await ok(bucket.download(f.path));assert.deepEqual(Buffer.from(await stored.arrayBuffer()),f.bytes);assert.ok((await member.api.storage.from('sesto-cda').download(f.path)).error);}
console.log('PASS AUD-023 real local Storage: deterministic PDFs, interrupted upload recovery, immutable bytes, concurrent confirmation and denied member');
