import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import pg from 'pg';
import {chromium,webkit,devices,expect} from '@playwright/test';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL,anon=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,service=process.env.SUPABASE_SERVICE_ROLE_KEY,dbUrl=process.env.QA_DB_URL;
assert.ok(process.env.QA_ISOLATED_ENV==='true'&&process.env.MEMBER_QA_LOCAL_ONLY==='1'&&url&&dbUrl&&['localhost','127.0.0.1'].includes(new URL(url).hostname)&&['localhost','127.0.0.1'].includes(new URL(dbUrl).hostname)&&anon&&service);
assert.equal(process.env.SC_STRUCTURAL_RPC,'false');assert.equal(process.env.SC_STRUCTURAL_RPC_RELEASE,'false');
const origin='http://127.0.0.1:3314',client=key=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}}),admin=client(service),root=new pg.Client({connectionString:dbUrl});await root.connect();
const ok=async q=>{const r=await q;if(r.error)throw Error(r.error.code+' '+r.error.message);return r.data;};
try{
 const create=async()=>{const email='g3-'+randomUUID()+'@example.invalid',password='LocalQA-'+randomUUID(),{user}=await ok(admin.auth.admin.createUser({email,password,email_confirm:true})),person=randomUUID();await root.query("insert into public.persone(id,nome,cognome,data_nascita) values($1,'QA',$2,'1990-01-01')",[person,person]);await root.query("insert into public.ruoli_utente(utente_id,ruolo) values($1,'socio')",[user.id]);await root.query("insert into public.collegamenti_persone(utente_id,persona_id,relazione) values($1,$2,'titolare')",[user.id,person]);return {id:user.id,email,password};};
 const member=await create(),other=await create();
 const notify=async(account,tipo,title,ref)=>{const q=await root.query("insert into public.notifiche(utente_id,tipo,riferimento,titolo,messaggio) values($1,$2,$3,$4,'QA PRIVATE') on conflict(utente_id,tipo,riferimento) do nothing returning id",[account.id,tipo,ref,title]);return q.rows[0]?.id;};
 const ref=randomUUID(),course=await notify(member,'riserva_corso','QA corso G3',ref),cert=await notify(member,'sollecito_certificato','QA certificato G3',randomUUID()),foreign=await notify(other,'quota_corso','QA ALTRUI G3',randomUUID());assert.ok(course&&cert&&foreign);assert.equal(await notify(member,'riserva_corso','QA corso G3',ref),undefined);
 const login=async(p,a)=>{await p.goto(origin+'/accedi');await p.locator('input[name=email]').first().fill(a.email);await p.locator('input[name=password]').fill(a.password);await p.getByRole('button',{name:'Accedi',exact:true}).click();await p.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname),{timeout:30000});};
 for(const [name,engine,options] of [['desktop',chromium,{viewport:{width:1440,height:1000}}],['android',chromium,{...devices['Pixel 7']}],['tablet',webkit,{...devices['iPad Mini']}],['mobile',webkit,{...devices['iPhone 13']}]]) {
 const browser=await engine.launch();try{const ctx=await browser.newContext(options);try{
 const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await login(p,member);await p.goto(origin+'/notifiche');await expect(p.getByRole('heading',{name:'Le mie notifiche'})).toBeVisible();
 await expect(p.getByRole('heading',{name:'Documenti e requisiti'})).toBeVisible();await expect(p.getByText('QA certificato G3',{exact:true})).toBeVisible();await expect(p.getByText('QA ALTRUI G3',{exact:true})).toHaveCount(0);
 const m=await ctx.request.get(origin+'/manifest.webmanifest');assert.equal(m.status(),200);const manifest=await m.json();assert.equal(manifest.display,'standalone');for(const icon of manifest.icons){const response=await ctx.request.get(origin+icon.src);assert.equal(response.status(),200);const body=await response.body();assert.equal(body.readUInt32BE(16),Number(icon.sizes.split('x')[0]));assert.equal(body.readUInt32BE(20),Number(icon.sizes.split('x')[1]));}
 assert.match((await ctx.request.get(origin+'/notifiche')).headers()['cache-control'],/no-store/);
 if(name==='desktop'){
  // Earlier desktop read/archive, forged ownership and duplicate checks passed in 46856364164.
  // Opt-out is a necessary precondition for the still unresolved re-enable sequence.
  const preference=p.getByRole('checkbox',{name:'Ricevi promemoria automatici via email'});
  const save=p.getByRole('button',{name:'Salva preferenze'});
  const accountMeta=async()=>(await ok(admin.auth.admin.getUserById(member.id))).user.user_metadata;
  const submitPreference=async(enabled)=>{
   await expect(save).toBeEnabled();
   if(enabled)await preference.check();else await preference.uncheck();
   if(enabled)await expect(preference).toBeChecked();else await expect(preference).not.toBeChecked();
   // An identical success alert can still be present from the previous action.
   // Require the new POST, durable metadata, then verify the rendered form.
   const [response]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/notifiche'),save.click()]);
   assert.ok(response.status()<400,'Preference save response '+response.status());
   await expect.poll(async()=>(await accountMeta()).sc_auto_email,{message:'Persisted automatic email preference',timeout:15000}).toBe(enabled);
   await expect(p.getByText('Preferenze salvate.',{exact:true})).toBeVisible();
   await expect(save).toBeEnabled();
   if(enabled)await expect(preference).toBeChecked();else await expect(preference).not.toBeChecked();
  };
  await submitPreference(false);await expect(p.getByText('QA certificato G3',{exact:true})).toBeVisible();console.log('PASS G3 preference opt-out persisted and rendered');
  await submitPreference(true);const meta=await accountMeta();assert.ok(Number.isFinite(Date.parse(meta.sc_auto_email_since)),'Missing re-enable timestamp');console.log('PASS G3 preference re-enable persisted and rendered');
  await expect.poll(()=>p.evaluate(async()=>Boolean(await navigator.serviceWorker.getRegistration())),{timeout:15000}).toBe(true);await expect.poll(()=>p.evaluate(()=>Boolean(navigator.serviceWorker.controller)),{timeout:15000}).toBe(true);await p.reload();await expect.poll(()=>p.evaluate(()=>Boolean(navigator.serviceWorker.controller))).toBe(true);
  assert.deepEqual(await p.evaluate(()=>caches.keys()),[]);await ctx.setOffline(true);await p.goto(origin+'/notifiche');await expect(p.getByRole('heading',{name:'Connessione non disponibile'})).toBeVisible();await expect(p.getByText('QA certificato G3',{exact:true})).toHaveCount(0);await ctx.setOffline(false);await p.goto(origin+'/notifiche');
  const logout=p.getByRole('button',{name:'Esci dal gestionale'});await logout.click();await expect(p.getByRole('heading',{name:'Accedi',exact:true})).toBeVisible();await p.goto(origin+'/notifiche');await expect(p.getByRole('heading',{name:'Accedi',exact:true})).toBeVisible();await login(p,other);await p.goto(origin+'/notifiche');await expect(p.getByText('QA ALTRUI G3',{exact:true})).toBeVisible();await expect(p.getByText('QA certificato G3',{exact:true})).toHaveCount(0);assert.deepEqual(await p.evaluate(()=>caches.keys()),[]);
 }
 assert.deepEqual(errors,[]);console.log('PASS G3 '+name+' notifications, manifest, icon sizes, private no-store'+(name==='desktop'?', preferences and offline/logout/switch':''));
 }finally{await ctx.close();}}finally{await browser.close();}
 }
}finally{await root.end();}
