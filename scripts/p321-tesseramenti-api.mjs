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
const row={richiesta_id:randomUUID(),adesione_id:a.id,numero:'00125',emessa:new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),scade:'2028-12-31',stato:'attiva',note:null};
const register=(api,rows)=>api.rpc('registra_tesseramenti_p321',{p_ente:issuer.id,p_righe:rows});
await denied(admin.api.from('tesseramenti').insert(payload).select('id'));
await denied(register(admin.api,[{...row,numero:null}]));
await denied(register(admin.api,[{...row,emessa:null}]));
await denied(register(member.api,[row]));
const secRow={...row,richiesta_id:randomUUID()};
const race=await Promise.all([register(admin.api,[row]),register(sec.api,[secRow])]);
assert.equal(race.filter(r=>!r.error).length,1);assert.equal(race.filter(r=>r.error?.code==='23505').length,1);
const id=race.find(r=>!r.error).data[0];
const t=await ok(db.from('tesseramenti').select('*').eq('id',id).single());
assert.equal(t.numero_tessera,'00125');assert.equal(t.revisione,1);
const winningActor=race[0].error?sec:admin,winningRow=race[0].error?secRow:row;
assert.deepEqual(await ok(register(winningActor.api,[winningRow])),[id]);await denied(register(winningActor.api,[{...winningRow,numero:'changed'}]));
await denied(register(race[0].error?admin.api:sec.api,[winningRow]));
await denied(register(admin.api,[{...row,richiesta_id:randomUUID(),adesione_id:b.id}]));
const c=await adhesion(sec.person);
await denied(register(admin.api,[{...row,richiesta_id:randomUUID(),adesione_id:b.id,numero:'00999'},{...row,richiesta_id:randomUUID(),adesione_id:c.id,numero:'00125'}]));
assert.equal((await ok(db.from('tesseramenti').select('id').eq('adesione_id',b.id))).length,0);
await denied(admin.api.from('adesioni').update({persona_id:accounts.istruttore.person}).eq('id',a.id).select('id'));
const args={p_id:id,p_revisione:1,p_adesione:a.id,p_ente:t.ente,p_numero:'00126',p_emessa:row.emessa,p_scade:'2028-12-31',p_stato:'attiva',p_note:null};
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
const optionalIssuer=await ok(admin.api.from('enti_tesseramento_p321').insert({nome:'QA optional '+randomUUID(),ambito_numero:'non_univoco',numero_obbligatorio:false,numero_case_sensitive:true,regola_scadenza:'manuale'}).select('id').single());
const optionalRow={...row,richiesta_id:randomUUID(),numero:null};
const optionalReg=()=>admin.api.rpc('registra_tesseramenti_p321',{p_ente:optionalIssuer.id,p_righe:[optionalRow]});
const [optionalId]=await ok(optionalReg());
const optional=await ok(db.from('tesseramenti').select('numero_tessera,numero_obbligatorio_snapshot,stato').eq('id',optionalId).single());
assert.deepEqual(optional,{numero_tessera:null,numero_obbligatorio_snapshot:false,stato:'attiva'});
assert.equal((await ok(admin.api.from('gest_elenco_tesseramenti').select('stato_effettivo').eq('id',optionalId).single())).stato_effettivo,'valida');
await denied(admin.api.rpc('registra_tesseramenti_p321',{p_ente:optionalIssuer.id,p_righe:[{...optionalRow,richiesta_id:randomUUID()}]}));
console.log('PASS optional issuer number and normalized duplicate guard after hosted differential');
console.log('PASS TESS: issuer policy, atomic batch rollback, direct API ACL, immutable parent, revision race, renewal history, reminder ACL');

const romeToday=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const plus=n=>{const d=new Date(romeToday+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const second={...row,richiesta_id:randomUUID(),adesione_id:b.id,numero:'QA-B',emessa:romeToday,scade:plus(10)};
const same=await Promise.all([register(admin.api,[second]),register(admin.api,[second])]);assert.deepEqual(same.map(x=>x.error),[null,null]);assert.deepEqual(same[0].data,same[1].data);
const bid=same[0].data[0];
await denied(register(admin.api,[{...row,richiesta_id:randomUUID(),adesione_id:c.id,numero:'qa-b'}]));
const third={...row,richiesta_id:randomUUID(),adesione_id:c.id,numero:'QA-C',emessa:romeToday,scade:plus(10),stato:'sospesa'};
const [cid]=await ok(register(sec.api,[third]));
await ok(db.from('impostazioni_promemoria').upsert({tipo:'tesseramento',attivo:true,giorni_anticipo:[30,15,7]},{onConflict:'tipo'}));
const getNotices=async card=>ok(db.from('notifiche').select('riferimento').eq('tipo','tesseramento').like('riferimento',card+':%'));
await ok(db.rpc('genera_promemoria_tessere'));assert.equal((await getNotices(bid)).length,1);assert.equal((await getNotices(cid)).length,0);
await ok(db.rpc('genera_promemoria_tessere'));assert.equal((await getNotices(bid)).length,1);
await ok(admin.api.rpc('aggiorna_tesseramento_p321',{p_id:bid,p_revisione:1,p_adesione:b.id,p_ente:issuer.nome,p_numero:'QA-B',p_emessa:romeToday,p_scade:plus(15),p_stato:'attiva',p_note:null}));
await ok(db.rpc('genera_promemoria_tessere'));assert.equal((await getNotices(bid)).length,2);
assert.equal((await ok(admin.api.from('gest_elenco_tesseramenti').select('stato_effettivo').eq('id',cid).single())).stato_effettivo,'sospesa');
await ok(db.auth.admin.updateUserById(sec.user,{ban_duration:'1h'}));
await denied(register(sec.api,[{...row,richiesta_id:randomUUID(),numero:'DISABLED'}]));
await denied(sec.api.rpc('aggiorna_tesseramento_p321',{...args,p_revisione:3}));
await ok(db.auth.admin.updateUserById(sec.user,{ban_duration:'none'}));
// Actual account-erasure preview and start, on synthetic secretary only.
// Their own card is removed, other members' history must survive.
const preview=await ok(admin.api.rpc('admin_anteprima_eliminazione_account',{p_utente:sec.user}));
assert.equal(preview.blocchi.length,0,JSON.stringify(preview.blocchi));
assert.ok(preview.conteggi.tesseramenti_revisioni>=0);
await ok(admin.api.rpc('admin_avvia_eliminazione_account',{p_utente:sec.user,p_hash:preview.hash,p_conferma:'ELIMINA DEFINITIVAMENTE'}));
assert.equal((await ok(db.from('tesseramenti').select('id').eq('id',cid))).length,0);
assert.equal((await ok(admin.api.from('tesseramenti_revisioni').select('id').eq('tessera_id',id))).length,2);
assert.equal((await ok(admin.api.from('tesseramenti_revisioni').select('id').eq('attore_id',sec.user))).length,0);
console.log('PASS repeated registration, configured case-insensitive uniqueness, reminder catch-up and dedup, disabled account and actual synthetic account erasure');

