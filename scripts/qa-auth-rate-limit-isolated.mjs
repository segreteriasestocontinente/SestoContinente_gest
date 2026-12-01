import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
const env=process.env,api=new URL(env.NEXT_PUBLIC_SUPABASE_URL);
assert.ok(['127.0.0.1','localhost'].includes(api.hostname)&&api.port==='54321');
assert.equal(env.QA_ISOLATED_ENV,'true');
assert.equal(env.SESTO_TEST_MODE,'true');
assert.equal(env.SC_STRUCTURAL_RPC+'/'+env.SC_STRUCTURAL_RPC_RELEASE,'false/false');
const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false};
const admin=createClient(api.href,env.SUPABASE_SERVICE_ROLE_KEY,{auth});
const client=createClient(api.href,env.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth});
const email='rate-limit-qa-'+randomUUID()+'@example.invalid';
const password=randomBytes(24).toString('hex');
const invalid='known-invalid-'+randomUUID();
const created=await admin.auth.admin.createUser({email,password,email_confirm:true});
assert.ok(!created.error&&created.data.user?.id,'synthetic account creation failed');
try {
 const control=await client.auth.signInWithPassword({email,password});
 assert.ok(!control.error&&control.data.user?.id===created.data.user.id,'valid control rejected');
 let rejected=0,limited=false;
 // A bounded acceptance test of the limiter, against one disposable local
 // fixture. The same deliberately invalid value is used every time; no guessing.
 for(let i=0;i<40;i++){
  const result=await client.auth.signInWithPassword({email,password:invalid});
  assert.equal(result.data.session,null,'invalid login must never establish a session');
  if(result.error?.status===429){limited=true;break;}
  assert.equal(result.error?.code,'invalid_credentials','unexpected provider response');
  rejected++;
 }
 console.log('AUTH-021 synthetic invalid submissions rejected='+rejected+' HTTP_429_observed='+limited);
 assert.ok(limited,'AUTH-021 rate limiter not demonstrated within bounded local test');
 console.log('PASS AUTH-021 provider rejects invalid credentials and returns HTTP 429');
} finally {
 await admin.auth.admin.deleteUser(created.data.user.id);
}
