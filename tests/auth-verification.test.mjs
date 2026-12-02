import test from 'node:test';
import assert from 'node:assert/strict';
import {signupVerificationCallback,requestSignupVerification} from '../lib/auth-verification.ts';
test('signup and resend use canonical configured origin, not request headers',()=>{
  assert.equal(signupVerificationCallback('https://public.example/'),'https://public.example/auth/callback?next=%2Frichiesta%2Fnuova');
  assert.equal(signupVerificationCallback('http://127.0.0.1:3314'),'http://127.0.0.1:3314/auth/callback?next=%2Frichiesta%2Fnuova');
  for(const value of [undefined,'invalid','http://public.example','https://user:secret@public.example','javascript:alert(1)'])assert.equal(signupVerificationCallback(value),null);
});
test('resend handles success, rejection, throttling and transport exceptions without raw error logging',async()=>{
  for(const [send,expected] of [
    [async()=>({error:null}),[]],
    [async()=>({error:{code:'user_not_found',message:'private identifier'}}),['provider_rejected']],
    [async()=>({error:{status:429}}),['rate_limited']],
    [async()=>({error:{code:'over_email_send_rate_limit'}}),['rate_limited']],
    [async()=>({error:{status:503}}),['provider_unavailable']],
    [async()=>{throw new Error('private token');},['provider_unavailable']]
  ]){
    const categories=[];
    assert.equal(await requestSignupVerification(send,c=>categories.push(c)),undefined);
    assert.deepEqual(categories,expected);
  }
});

test('configured callback discards a stale path and query without changing the configured origin',()=>{
  assert.equal(signupVerificationCallback('https://public.example/old?next=https://other.example'),'https://public.example/auth/callback?next=%2Frichiesta%2Fnuova');
});
