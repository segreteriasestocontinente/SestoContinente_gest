// Signup and resend share the same configured origin; never derive it from request headers.
export function signupVerificationCallback(origin:string|undefined):string|null{
  try{
    if(!origin)return null;
    const site=new URL(origin);
    if(site.username||site.password||(site.protocol!=='https:'&&!(site.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(site.hostname))))return null;
    return new URL('/auth/callback?next=%2Frichiesta%2Fnuova',site.origin).href;
  }catch{return null;}
}
type ProviderError={name?:string;status?:number;code?:string};
type Category='rate_limited'|'provider_unavailable'|'provider_rejected';
export function signupProviderCategory(error:ProviderError):Category{
  const limited=error.status===429||error.code==='over_request_rate_limit'||error.code==='over_email_send_rate_limit';
  const unavailable=error.name==='AuthRetryableFetchError'||error.status===0||error.status===408||
    (typeof error.status==='number'&&error.status>=500)||error.code==='request_timeout'||error.code==='unexpected_failure';
  return limited?'rate_limited':unavailable?'provider_unavailable':'provider_rejected';
}
export async function requestSignupVerification(send:()=>Promise<{error:ProviderError|null}>,report:(category:Category)=>void):Promise<void>{
  try{
    const {error}=await send();
    if(error)report(signupProviderCategory(error));
  }catch{report('provider_unavailable');}
}
