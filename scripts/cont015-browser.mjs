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
 const staff=await account('segreteria','staff');
 const staffApi=createClient(api.href,e.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 await ok(staffApi.auth.signInWithPassword({email:staff.email,password}));
 const date=(await db.query("select ((now() AT TIME ZONE 'Europe/Rome')::date + 30)::text as dal")).rows[0].dal;
 const names={open:'QA '+run+' aperto',cancelled:'QA '+run+' annullato',closed:'QA '+run+' chiuso'};
 async function event(name,state){
  const payload={p_id:null,p_titolo:name,p_destinazione:'QA piscina',p_descrizione:'Evento sintetico isolato',p_dal:date,p_al:date,p_costo:0,p_posti:10,p_stato:'aperto'};
  const id=await ok(staffApi.rpc('area_soci_salva_evento',payload));
  if(state!=='aperto')await ok(staffApi.rpc('area_soci_salva_evento',{...payload,p_id:id,p_stato:state}));
  return id;
 }
 const open=await event(names.open,'aperto'),cancelled=await event(names.cancelled,'annullato'),closed=await event(names.closed,'chiuso');
 const old=await ok(staffApi.from('eventi_soci').select('id').eq('id',cancelled).gte('al',date).neq('stato','annullato').eq('stato','annullato'));
 check(old.length===0,'REPRODUCED contradictory previous upcoming cancelled filter');
 const preserved=await val('select jsonb_agg(to_jsonb(e) order by id) from public.eventi_soci e where id=any($1::uuid[])',[[open,cancelled,closed]]);
 device='desktop';engine=await chromium.launch();ctx=await engine.newContext({viewport:{width:1440,height:1000}});p=await ctx.newPage();
 const errors=[];p.on('pageerror',err=>errors.push(err.message));
 await p.goto(origin+'/accedi');await p.locator('input[name=email]').first().fill(staff.email);await p.locator('input[name=password]').fill(password);await p.getByRole('button',{name:'Accedi',exact:true}).click();
 await p.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});
 const base=origin+'/gestione-eventi?'+new URLSearchParams({periodo:'prossimi',dal:date,q:run});
 await p.goto(base);
 await expect(p.getByRole('link',{name:names.open,exact:true})).toBeVisible({timeout:30000});
 await expect(p.getByRole('link',{name:names.closed,exact:true})).toBeVisible();
 await expect(p.getByRole('link',{name:names.cancelled,exact:true})).toHaveCount(0);
 check(true,'default upcoming list still excludes cancelled events');
 await p.goto(base+'&stato=annullato');
 await expect(p.getByRole('link',{name:names.cancelled,exact:true})).toBeVisible();
 await expect(p.getByRole('link',{name:names.open,exact:true})).toHaveCount(0);
 await expect(p.getByRole('link',{name:names.closed,exact:true})).toHaveCount(0);
 await expect(p.getByText('1 eventi trovati',{exact:true})).toBeVisible();
 check(true,'CONT-015 explicit cancelled upcoming filter returns the matching event');
 await p.screenshot({path:output+'/cont015-eventi-annullati.png'});
 await p.getByRole('link',{name:names.cancelled,exact:true}).click();
 await p.waitForURL(u=>u.pathname==='/gestione-eventi/'+cancelled);
 await expect(p.getByRole('heading',{name:names.cancelled,exact:true})).toBeVisible();
 check(true,'cancelled event historical detail accessible to staff');
 assert.deepEqual(await val('select jsonb_agg(to_jsonb(e) order by id) from public.eventi_soci e where id=any($1::uuid[])',[[open,cancelled,closed]]),preserved);
 assert.deepEqual(errors,[]);
 await writeFile(output+'/cont015-report.json',JSON.stringify({result:'PASS',checks:report},null,2));
}catch(err){
 if(p)await p.screenshot({path:output+'/'+device+'-failure.png'}).catch(()=>{});
 await writeFile(output+'/cont015-report.json',JSON.stringify({result:'FAIL',device,checks:report,error:String(err.message)},null,2));throw err;
}finally{await ctx?.close();await engine?.close();await db.end();}
