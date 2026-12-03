'use server';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {requireUser} from '@/lib/security';

export async function markAccountNotification(form:FormData){
 const {supabase,user}=await requireUser();
 const p_id=String(form.get('id')??'');
 if(!/^[0-9a-f-]{36}$/i.test(p_id))redirect('/notifiche?msg=errore');
 const {data:owned,error:ownershipError}=await supabase.from('notifiche').select('id').eq('id',p_id).eq('utente_id',user.id).maybeSingle();
 if(ownershipError||!owned)redirect('/notifiche?msg=errore');
 // A lost response can follow a committed update. Confirm the persisted
 // result under the same ownership restriction instead of reporting a false error.
 await supabase.rpc('segna_notifica_letta',{p_id});
 const {data:notification,error:readError}=await supabase.from('notifiche').select('letta_il').eq('id',p_id).eq('utente_id',user.id).maybeSingle();
 revalidatePath('/notifiche');revalidatePath('/area-personale');
 redirect('/notifiche?msg='+(readError||!notification?.letta_il?'errore':'letta'));
}

/** Account-owned opt-out; do not modify notification rows or account roles. */
export async function saveNotificationPreference(form:FormData){
 const {supabase,user}=await requireUser();
 const enabled=form.get('automatiche')==='si';
 const wasEnabled=user.user_metadata?.sc_auto_email!==false;
 const metadata:Record<string,unknown>={sc_auto_email:enabled};
 if(enabled&&!wasEnabled)metadata.sc_auto_email_since=new Date().toISOString();
 const {error}=await supabase.auth.updateUser({data:metadata});
 revalidatePath('/notifiche');revalidatePath('/area-personale');
 redirect('/notifiche?msg='+(error?'preferenze_errore':'preferenze'));
}
