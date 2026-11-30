// Real browser and real JWT, disposable local Supabase only. Sequential devices.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {createClient} from '@supabase/supabase-js';
import {chromium,webkit,devices,expect} from '@playwright/test';
import pg from 'pg';
const {Client}=pg,e=process.env,output='artifacts/continuity';
const api=new URL(e.NEXT_PUBLIC_SUPABASE_URL||'http://invalid'),dbUrl=new URL(e.QA_DB_URL||'http://invalid');
const origin='http://127.0.0.1:3314',local=u=>['localhost','127.0.0.1'].includes(u.hostname);
assert.ok(e.QA_ISOLATED_ENV==='true'&&e.MEMBER_QA_LOCAL_ONLY==='1'&&e.SESTO_EMAIL_MODE==='simulate');
assert.equal(e.SC_STRUCTURAL_RPC,'false');assert.equal(e.SC_STRUCTURAL_RPC_RELEASE,'false');
assert.ok(local(api)&&api.port==='54321'&&local(dbUrl)&&dbUrl.port==='54322'&&dbUrl.pathname==='/postgres');
assert.ok(e.SUPABASE_SERVICE_ROLE_KEY&&e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
await mkdir(output,{recursive:true});
const admin=createClient(api.href,e.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const db=new Client({connectionString:dbUrl.href});await db.connect();
const password='QA-Local-'+randomUUID(),run=randomUUID().slice(0,8),report=[];
const check=(condition,label)=>{assert.ok(condition,label);report.push(label);console.log('PASS '+label);};
async function ok(query){const {data,error}=await query;if(error)throw Error(error.code+' '+error.message);return data;}
async function val(sql,args=[]){return Object.values((await db.query(sql,args)).rows[0])[0];}
async function account(role,suffix){
 const email='continuity-'+run+'-'+suffix+'@example.invalid';
 const {user}=await ok(admin.auth.admin.createUser({email,password,email_confirm:true}));
 const person=randomUUID();
 await db.query('insert into public.persone(id,nome,cognome) values($1,$2,$3)',[person,'QA','CONT Browser '+suffix]);
 await db.query("insert into public.collegamenti_persone values($1,$2,'titolare')",[user.id,person]);
 await db.query('insert into public.ruoli_utente(utente_id,ruolo) values($1,$2)',[user.id,role]);
 return {email,id:user.id,person};
}
let engine,ctx,p,device='setup';
try{
 const staff=await account('segreteria','staff'),second=await account('segreteria','second'),other=await account('socio','other');
 async function client(a){const c=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});await ok(c.auth.signInWithPassword({email:a.email,password}));return c;}
 const first=await client(staff),otherStaff=await client(second),unrelated=await client(other);
 const date=await val("select ((now() AT TIME ZONE 'Europe/Rome')::date+30)::text");
 const initial={p_id:null,p_titolo:'QA '+run+' evento concorrente',p_destinazione:'Piscina iniziale',p_descrizione:'Descrizione iniziale',p_dal:date,p_al:date,p_costo:10,p_posti:20,p_stato:'aperto'};
 const id=await ok(first.rpc('area_soci_salva_evento',initial)),payload={...initial,p_id:id};
 const snapshot=async()=>val('select jsonb_build_object(\'titolo\',titolo,\'destinazione\',destinazione,\'descrizione\',descrizione,\'dal\',dal,\'al\',al,\'costo\',costo,\'posti\',posti,\'stato\',stato) from public.eventi_soci where id=$1',[id]);
 const original=await snapshot();
 await ok(otherStaff.rpc('area_soci_salva_evento',{...payload,p_destinazione:'Piscina nuova'}));
 await ok(first.rpc('area_soci_salva_evento',{...payload,p_descrizione:'Nuova descrizione'}));
 check((await snapshot()).destinazione==='Piscina iniziale','REPRODUCED old full-form save overwrote concurrent destination');
 // Restore only the synthetic event before exercising the new editor.
 await ok(first.rpc('area_soci_salva_evento',payload));
 assert.deepEqual(await snapshot(),original);
 const invalid=await unrelated.rpc('area_soci_salva_evento_cas',{...payload,p_atteso:original});
 check(invalid.error?.code==='42501','unrelated member cannot use event CAS');
 const manager=await account('istruttore','unassigned'),managerApi=await client(manager);
 const notOwner=await managerApi.rpc('area_soci_salva_evento_cas',{...payload,p_atteso:original});
 check(notOwner.error?.code==='42501','unassigned instructor cannot use event CAS');
 const results=await Promise.all([first.rpc('area_soci_salva_evento_cas',{...payload,p_atteso:original,p_destinazione:'CAS piscina A'}),otherStaff.rpc('area_soci_salva_evento_cas',{...payload,p_atteso:original,p_destinazione:'CAS piscina B'})]);
 check(results.filter(x=>!x.error).length===1&&results.filter(x=>x.error?.code==='P3810').length===1,'concurrent event edits exactly one succeeds');
 await ok(first.rpc('area_soci_salva_evento',payload));
 device='desktop';engine=await chromium.launch();
 const contexts=[];
 async function login(a){const c=await engine.newContext({viewport:{width:1440,height:1000}});contexts.push(c);const page=await c.newPage();await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(a.email);await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:'Accedi',exact:true}).click();await page.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});await page.goto(origin+'/gestione-eventi/'+id+'?tab=informazioni');await page.getByRole('button',{name:'Modifica evento'}).click();await expect(page.getByRole('dialog')).toBeVisible();return page;}
 const a=await login(staff),b=await login(second);p=a;
 await b.getByLabel('Destinazione',{exact:true}).fill('Piscina confermata da secondo operatore');
 await b.getByRole('button',{name:'Salva modifiche'}).click();await b.waitForURL(u=>u.searchParams.get('msg')==='ok',{timeout:30000});
 const afterB=await snapshot();
 await a.getByLabel('Descrizione',{exact:true}).fill('Descrizione da primo operatore');
 await a.getByRole('button',{name:'Salva modifiche'}).click();
 await expect(a.getByRole('dialog').getByRole('alert')).toContainText('L’evento è stato modificato da un altro operatore',{timeout:20000});
 assert.deepEqual(await snapshot(),afterB);
 check(true,'CONT-016 stale browser edit rejected without losing destination');
 await a.screenshot({path:output+'/cont016-conflitto.png'});
 a.once('dialog',d=>d.accept());await a.reload();await a.getByRole('button',{name:'Modifica evento'}).click();
 await a.getByLabel('Descrizione',{exact:true}).fill('Descrizione aggiornata dopo ricarica');
 await a.getByRole('button',{name:'Salva modifiche'}).click();await a.waitForURL(u=>u.searchParams.get('msg')==='ok',{timeout:30000});
 const final=await snapshot();check(final.destinazione===afterB.destinazione&&final.descrizione==='Descrizione aggiornata dopo ricarica','fresh edit saves intended change and retains previous correction');
 await a.screenshot({path:output+'/cont016-salvato.png'});
 for(const c of contexts)await c.close();p=null;
 await writeFile(output+'/cont016-report.json',JSON.stringify({result:'PASS',checks:report},null,2));
}catch(err){
 if(p)await p.screenshot({path:output+'/'+device+'-failure.png'}).catch(()=>{});
 await writeFile(output+'/cont016-report.json',JSON.stringify({result:'FAIL',device,checks:report,error:String(err.message)},null,2));throw err;
}finally{await ctx?.close();await engine?.close();await db.end();}
