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
 const staff=await account('segreteria','staff'),second=await account('segreteria','second'),member=await account('socio','member');
 async function client(a){const c=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});await ok(c.auth.signInWithPassword({email:a.email,password}));return c;}
 const first=await client(staff),other=await client(second),id=member.person;
 const baseline={telefono:'0511111111',email:'qa-'+run+'@example.invalid'};
 await ok(first.from('persone').update(baseline).eq('id',id).select('id').single());
 const snapshot=()=>val('select to_jsonb(p) from public.persone p where id=$1',[id]);
 // Actual legacy shape: a stale editor submitted both changed and unchanged contact fields.
 await ok(other.from('persone').update({telefono:'0522222222'}).eq('id',id).select('id').single());
 await ok(first.from('persone').update({...baseline,email:'legacy-'+run+'@example.invalid'}).eq('id',id).select('id').single());
 check((await snapshot()).telefono===baseline.telefono,'REPRODUCED legacy stale member update overwrote telephone');
 await ok(first.from('persone').update(baseline).eq('id',id).select('id').single());
 device='desktop';engine=await chromium.launch();
 const contexts=[],errors=[];
 async function login(a){const c=await engine.newContext({viewport:{width:1440,height:1000}});contexts.push(c);const page=await c.newPage();page.on('pageerror',err=>errors.push(err.message));await page.goto(origin+'/accedi');await page.locator('input[name=email]').first().fill(a.email);await page.locator('input[name=password]').fill(password);await page.getByRole('button',{name:'Accedi',exact:true}).click();await page.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});await page.goto(origin+'/gestionale/soci/'+id+'?tab=anagrafica');await page.getByRole('button',{name:'Modifica anagrafica e recapiti'}).click();await expect(page.getByRole('dialog')).toBeVisible();return page;}
 const a=await login(staff),b=await login(second);p=a;
 const field=(page,name)=>page.getByRole('dialog').locator('input[name="'+name+'"]');
 await expect(field(a,'telefono')).toHaveValue(baseline.telefono);
 await expect(field(b,'telefono')).toHaveValue(baseline.telefono);
 await field(b,'telefono').fill('0533333333');
 await b.getByRole('dialog').getByRole('button',{name:'Salva modifiche'}).click();
 await b.waitForURL(u=>u.searchParams.get('msg')==='salvato',{timeout:30000});
 const afterB=await snapshot();check(afterB.telefono==='0533333333','second staff telephone correction persisted');
 await field(a,'email').fill('new-'+run+'@example.invalid');
 await a.getByRole('dialog').getByRole('button',{name:'Salva modifiche'}).click();
 await expect(a.getByRole('dialog').getByRole('alert')).toContainText('L’anagrafica è stata modificata da un altro operatore',{timeout:20000});
 assert.deepEqual(await snapshot(),afterB);
 check(true,'CONT-017 stale member editor rejected and entire row unchanged');
 await a.screenshot({path:output+'/cont017-conflitto.png'});
 a.once('dialog',d=>d.accept());await a.reload();await a.getByRole('button',{name:'Modifica anagrafica e recapiti'}).click();
 await expect(field(a,'telefono')).toHaveValue(afterB.telefono);
 await field(a,'email').fill('new-'+run+'@example.invalid');
 await a.getByRole('dialog').getByRole('button',{name:'Salva modifiche'}).click();
 await a.waitForURL(u=>u.searchParams.get('msg')==='salvato',{timeout:30000});
 const final=await snapshot();
 check(final.telefono===afterB.telefono&&final.email==='new-'+run+'@example.invalid','fresh member edit retained concurrent telephone correction');
 assert.deepEqual(errors,[]);
 await a.screenshot({path:output+'/cont017-salvato.png'});
 for(const c of contexts)await c.close();p=null;
 await writeFile(output+'/cont017-report.json',JSON.stringify({result:'PASS',checks:report},null,2));
}catch(err){
 if(p)await p.screenshot({path:output+'/'+device+'-failure.png'}).catch(()=>{});
 await writeFile(output+'/cont017-report.json',JSON.stringify({result:'FAIL',device,checks:report,error:String(err.message)},null,2));throw err;
}finally{await ctx?.close();await engine?.close();await db.end();}
