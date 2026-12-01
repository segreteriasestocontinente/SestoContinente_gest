import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createClient} from '@supabase/supabase-js';
import {chromium,webkit,devices,expect} from '@playwright/test';
const env=process.env,api=new URL(env.NEXT_PUBLIC_SUPABASE_URL),app=new URL(env.NEXT_PUBLIC_SITE_URL);
for(const [url,port] of [[api,'54321'],[app,'3314']])assert.ok(['localhost','127.0.0.1'].includes(url.hostname)&&url.port===port);
assert.equal(env.QA_ISOLATED_ENV,'true');
assert.equal(env.SESTO_TEST_MODE,'true');
assert.equal(env.SC_STRUCTURAL_RPC+'/'+env.SC_STRUCTURAL_RPC_RELEASE,'false/false');
assert.equal(env.SC_TURNSTILE_ENABLED,'true');
assert.equal(env.SC_TURNSTILE_SITE_KEY,'1x00000000000000000000AA');
const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false};
const admin=createClient(api.href,env.SUPABASE_SERVICE_ROLE_KEY,{auth});
const publicClient=()=>createClient(api.href,env.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth});
const email=()=> 'turnstile-'+randomUUID()+'@example.invalid',password=()=>randomBytes(24).toString('hex');
async function account(){
 const a={email:email(),password:password()};
 const result=await admin.auth.admin.createUser({...a,email_confirm:true});
 assert.ok(!result.error,'synthetic account creation failed');return {...a,id:result.data.user.id};
}
async function messages(address,kind){
 const response=await fetch('http://127.0.0.1:54324/api/v1/messages');assert.ok(response.ok);
 const data=await response.json(),found=[];
 for(const m of data.messages??[]){
  if(!m.To?.some(t=>t.Address.toLowerCase()===address))continue;
  const r=await fetch('http://127.0.0.1:54324/api/v1/message/'+encodeURIComponent(m.ID));assert.ok(r.ok);
  const full=await r.json();
  for(const match of (full.HTML??'').matchAll(/href=["']([^"']+)["']/gi)){
   let u;try{u=new URL(match[1].replaceAll('&amp;','&'));}catch{continue;}
   if(!['127.0.0.1','localhost'].includes(u.hostname)||u.port!=='54321'||u.pathname!=='/auth/v1/verify'||u.searchParams.get('type')!==kind)continue;
   found.push({id:m.ID,url:u.href});break;
  }
 }
 return found;
}
async function waitMail(address,kind,previous=[]){
 for(let i=0;i<40;i++){const found=(await messages(address,kind)).find(m=>!previous.includes(m.id));if(found)return found;await delay(500);}
 throw Error('local email not found');
}
let stage='native-no-token';
try{
 const a=await account(),client=publicClient();
 for(const [name,call] of [
  ['login',()=>client.auth.signInWithPassword({email:a.email,password:a.password})],
  ['signup',()=>client.auth.signUp({email:email(),password:password()})],
  ['recovery',()=>client.auth.resetPasswordForEmail(a.email)],
  ['resend',()=>client.auth.resend({type:'signup',email:email()})]
 ]){
  const r=await call();assert.equal(r.error?.code,'captcha_failed','native missing-token rejection: '+name);
  console.log('PASS AUTH-021 native missing-token rejection '+name);
 }
 for(const [name,engine,settings] of [
  ['desktop-chromium',chromium,{viewport:{width:1440,height:900}}],
  ['iphone-webkit',webkit,devices['iPhone 13']],
  ['ipad-webkit',webkit,devices['iPad Pro 11']]
 ]){
  const browser=await engine.launch();const context=await browser.newContext({...settings,baseURL:app.href});
  try{
   const page=await context.newPage(),user=await account(),newEmail=email(),newPass=password();
   const diagnostic={scriptFailed:false,scriptLoaded:false,frameFailed:false,jsError:false};
   page.on('requestfailed',r=>{if(r.url().startsWith('https://challenges.cloudflare.com/')){if(r.resourceType()==='script')diagnostic.scriptFailed=true;else diagnostic.frameFailed=true;}});
   page.on('response',r=>{if(r.url().startsWith('https://challenges.cloudflare.com/turnstile/v0/api.js')&&r.ok())diagnostic.scriptLoaded=true;});
   page.on('pageerror',()=>{diagnostic.jsError=true;});
   try{
   const loginForm=()=>page.locator('form').filter({has:page.getByRole('button',{name:'Accedi',exact:true})});
   const ready=async(form,label)=>{
    const phase=stage;
    // interaction-only may collapse the widget when the challenge is automatic.
    // The form must still mount the real widget and obtain a token before enabling.
    stage=phase+' challenge-mounted';
    await expect(form.locator('[data-auth-challenge]')).toBeAttached();
    stage=phase+' challenge-token';
    await expect(form.getByRole('button',{name:label,exact:true})).toBeEnabled({timeout:40000});
    stage=phase+' responsive-layout';
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'responsive overflow');
    stage=phase+' submit';
   };
   stage=name+' signup navigate';
   await page.goto('/registrati');
   const signup=page.locator('form').filter({has:page.getByRole('button',{name:'Crea account',exact:true})});
   stage=name+' signup fields';
   await signup.locator('input[name=email]').fill(newEmail);
   await signup.locator('input[name=password]').fill(newPass);
   await signup.locator('input[name=confirm]').fill(newPass);
   stage=name+' signup consent';
   await signup.locator('input[name=presa_visione]').check();
   stage=name+' signup';
   await ready(signup,'Crea account');
   await signup.getByRole('button',{name:'Crea account',exact:true}).click();
   stage=name+' signup redirect';
   await expect(page).toHaveURL(/\/registrati\?ok=verifica/,{timeout:30000});
   stage=name+' signup email';
   const mail=await waitMail(newEmail,'signup');
   console.log('PASS AUTH-021 '+name+' signup with native CAPTCHA');
   stage=name+' resend';
   await page.goto('/accedi');
   await page.getByText('Non hai ricevuto l’email di verifica?',{exact:true}).click();
   const resend=page.locator('details').filter({hasText:'Non hai ricevuto l’email di verifica?'});
   await resend.locator('input[name=email]').fill(newEmail);
   await ready(resend,'Richiedi nuova email');
   await delay(1100);
   await resend.getByRole('button',{name:'Richiedi nuova email',exact:true}).click();
   await expect(resend.getByText('Se l’account richiede una verifica',{exact:false})).toBeVisible();
   stage=name+' resend email';
   await waitMail(newEmail,'signup',[mail.id]);
   console.log('PASS AUTH-021 '+name+' resend with local email');
   stage=name+' recovery';
   await page.goto('/accedi?recupero=1');
   const recovery=page.locator('details').filter({hasText:'Password dimenticata?'});
   await recovery.locator('input[name=email]').fill(user.email);
   await ready(recovery,'Invia link di recupero');
   await recovery.getByRole('button',{name:'Invia link di recupero',exact:true}).click();
   await expect(recovery.getByText('Se l’account esiste e l’invio va a buon fine',{exact:false})).toBeVisible();
   stage=name+' recovery email';
   const link=await waitMail(user.email,'recovery');
   assert.equal(new URL(new URL(link.url).searchParams.get('redirect_to')).origin,app.origin);
   stage=name+' recovery callback';
   await page.goto(link.url);await expect(page).toHaveURL(u=>u.pathname==='/nuova-password',{timeout:15000});
   stage=name+' recovery password update';
   const changed=password();
   await page.locator('input[name=password]').fill(changed);
   await page.locator('input[name=confirm]').fill(changed);
   await page.getByRole('button',{name:'Salva password'}).click();
   await page.waitForURL(u=>!['/nuova-password','/smista','/accedi','/'].includes(u.pathname),{timeout:30000});
   stage=name+' recovery logout';
   await page.getByRole('button',{name:'Esci dal gestionale',exact:true}).click();
   await expect(page).toHaveURL(u=>u.pathname==='/accedi'&&u.searchParams.get('msg')==='uscita');
   console.log('PASS AUTH-021 '+name+' recovery callback and password change');
   stage=name+' login retry';
   const form=loginForm();await form.locator('input[name=email]').fill(user.email);await form.locator('input[name=password]').fill(user.password);
   await ready(form,'Accedi');await form.getByRole('button',{name:'Accedi',exact:true}).click();
   await expect(form.getByText('Email o password non corrette',{exact:false})).toBeVisible();
   await form.locator('input[name=password]').fill(changed);
   await ready(form,'Accedi');await form.getByRole('button',{name:'Accedi',exact:true}).click();
   await page.waitForURL(u=>!['/accedi','/smista','/'].includes(u.pathname),{timeout:30000});
   console.log('PASS AUTH-021 '+name+' login and challenge renewal');
   }catch(e){
    const signals=await page.evaluate(()=>({challengeMounted:!!document.querySelector('[data-auth-challenge]'),widgetFrame:!!document.querySelector('[data-auth-challenge] iframe'),apiLoaded:!!window.turnstile,unavailableMessage:document.body.innerText.includes('Verifica di sicurezza non disponibile'),configurationError:document.body.innerText.includes('Verifica di sicurezza temporaneamente non disponibile'),authFormError:!!document.querySelector('.sc-auth-form [role=alert]')})).catch(()=>null);
    console.log('AUTH-021 browser diagnostics',JSON.stringify({profile:name,stage,...diagnostic,signals}));
    throw e;
   }
  }finally{await context.close();await browser.close();}
 }
 stage='script unavailable';
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage();
  await page.route('https://challenges.cloudflare.com/**',r=>r.abort());
  await page.goto(app.origin+'/accedi');
  const login=page.getByRole('button',{name:'Accedi',exact:true});
  await expect(login).toBeDisabled();
  await expect(page.getByText('Verifica di sicurezza non disponibile.',{exact:false})).toBeVisible({timeout:30000});
  console.log('PASS AUTH-021 blocked script fails closed');
 }finally{await browser.close();}
}catch(e){const message=String(e.message??'');const category=/strict mode violation/i.test(message)?'ambiguous-locator':/timeout/i.test(message)?'timeout':/not found/i.test(message)?'fixture-not-found':/overflow/i.test(message)?'responsive-overflow':/expect\(/.test(message)?'assertion':e.name==='AssertionError'?'assertion':'operation';console.error('FAIL AUTH-021',stage,e.name,category);process.exitCode=1;}
