'use server';
import {compilaProvincia} from '@/lib/province-comuni';

import {validBirthDate,minorAge,imageChoice} from '@/lib/application-input';
import {versioneImmagini} from '@/lib/scelte';
import {validaCF} from '@/lib/codice-fiscale';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import {signupVerificationCallback,requestSignupVerification,signupProviderCategory} from '@/lib/auth-verification';
import { requireStaff, requireRegistrationUser } from '@/lib/security';
import {applicationLegalConfig,isTestApplication} from '@/lib/application-config';
import {decisionValidation,isReviewDecision,reviewError,type DecisionResult} from '@/lib/application-review';
import {identityFromForm,identityFields,verificaAnagrafica,type Identity,type CFResult} from '@/lib/verifica-anagrafica';

const asText = (form: FormData, field: string) => String(form.get(field) ?? '').trim();
// Le password sono credenziali opache: anche gli spazi sono significativi.
const passwordText = (form: FormData, field: string) => String(form.get(field) ?? '');
const go = (path: string, msg: string) => redirect(`${path}?msg=${msg}`);

export async function registerAction(form: FormData) {
  const email = asText(form, 'email').toLowerCase();
  const password = passwordText(form, 'password');
  if (!email.includes('@'))return {error:'Inserisci un indirizzo email valido.',field:'email'};
  if (password.length < 10 || password !== passwordText(form, 'confirm')) {
    return {error:'La password deve avere almeno 10 caratteri e corrispondere alla conferma.',field:'password'};
  }
  const supabase = await createClient();
  const callback=signupVerificationCallback(process.env.NEXT_PUBLIC_SITE_URL);
  if (!callback) return {error:'Registrazione temporaneamente non disponibile. Contatta la segreteria.'};
  const initialLegal=applicationLegalConfig('00000000-0000-4000-8000-000000000001');
  const legal=process.env.SESTO_LEGAL_MANAGED==='true'&&!initialLegal.testMode?await (await import('@/lib/legal-documents')).managedLegal(initialLegal):initialLegal,scelta=imageChoice(form);
  const imageVersion=legal.testMode?'TEST-COLLAUDO-1':versioneImmagini;
  if(!legal.configured||asText(form,'statuto_versione_vista')!==legal.statutoVersion||asText(form,'privacy_versione_vista')!==legal.privacyVersion||asText(form,'immagini_versione_vista')!==imageVersion)return {error:'I documenti sono cambiati. Ricarica la registrazione e leggili nuovamente.'};
  if(form.get('flag_statuto')!=='on'||form.get('flag_privacy')!=='on'||!['si','no'].includes(scelta))return {error:'Conferma la lettura dei documenti e la scelta sulle immagini.'};
  const required=['nome','cognome','luogo_nascita','indirizzo','cap','comune','telefono','stato_nascita'];
  const missing=required.find(k=>asText(form,k).length<(k==='telefono'?5:k==='cap'?4:2));
  const birth=asText(form,'data_nascita');
  if(!validBirthDate(birth)||missing)return {error:'Completa correttamente i dati della domanda.',field:missing??'data_nascita'};
  if(minorAge(birth)&&(['nome_tutore','cognome_tutore'].some(k=>asText(form,k).length<2)||!['Madre','Padre','Tutore legale'].includes(asText(form,'parentela_tutore'))))return {error:'Completa i dati del tutore.'};
  const cf=asText(form,'codice_fiscale').toUpperCase();
  if(cf&&!validaCF(cf))return {error:'Controlla il codice fiscale.',field:'codice_fiscale'};
  await compilaProvincia(form,'nascita');
  if(cf){const check=await verificaAnagrafica(identityFromForm(form));if(check.status==='mismatch')return {error:check.message,field:'codice_fiscale'};}
  // Prefill only: metadata is user-editable and is validated again by the
  // authenticated application action and the existing SQL transaction.
  const fields=['nome','cognome','data_nascita','luogo_nascita','codice_fiscale','indirizzo','cap','comune','telefono','stato_nascita','provincia_nascita','sesso_cf','nome_tutore','cognome_tutore','parentela_tutore','emergenza_nome','emergenza_telefono'];
  const registration=Object.fromEntries(fields.map(k=>[k,asText(form,k).slice(0,250)]));
  let signup:Awaited<ReturnType<typeof supabase.auth.signUp>>;
  try{
    signup=await supabase.auth.signUp({
      email,
      password,
      options: { data:{presa_visione:'si',versione_privacy:legal.privacyVersion,immagini:scelta,versione_immagini:imageVersion,registrazione_domanda:{...registration,flag_statuto:true,flag_privacy:true,versione_statuto:legal.statutoVersion,versione_privacy:legal.privacyVersion}},emailRedirectTo: callback },
    });
  }catch{
    console.warn('[auth.signup.provider]',{category:'provider_unavailable'});
    return {error:'Registrazione temporaneamente non disponibile. Riprova.',httpStatus:503 as const};
  }
  const {data,error}=signup;
  if(error){
    const category=signupProviderCategory(error);
    console.warn('[auth.signup.provider]',{category});
    if(category==='rate_limited')return {error:'Troppi tentativi di registrazione. Attendi prima di riprovare.',httpStatus:429 as const};
    if(category==='provider_unavailable')return {error:'Registrazione temporaneamente non disponibile. Riprova.',httpStatus:503 as const};
    return {error:'Registrazione non completata. Controlla i dati o riprova.'};
  }
  return {next:data.session?'/richiesta/nuova' as const:'/registrati?ok=verifica' as const};
}

export async function loginAction(form: FormData) {
  const supabase = await createClient();
  const { data,error } = await supabase.auth.signInWithPassword({
    email: asText(form, 'email').toLowerCase(), password: passwordText(form, 'password'),
  });
  if (error) {
    // Registra soltanto categorie predefinite, mai messaggi del provider,
    // credenziali, indirizzi, token o altri identificativi.
    const unavailable=error.name==='AuthRetryableFetchError'||error.status===0||error.status===408||
      (typeof error.status==='number'&&error.status>=500)||error.code==='request_timeout'||error.code==='unexpected_failure';
    const limited=error.status===429||error.code==='over_request_rate_limit';
    const category=limited?'rate_limited':unavailable?'provider_unavailable':
      error.code==='invalid_credentials'?'credentials_rejected':error.code==='email_not_confirmed'?'unverified':'provider_rejected';
    console.warn('[auth.login.provider]',{category});
    if(limited)return {error:'Troppi tentativi di accesso. Attendi prima di riprovare.',httpStatus:429 as const};
    if(unavailable)return {error:'Accesso temporaneamente non disponibile. Riprova.',httpStatus:503 as const};
    return {error:error.code==='email_not_confirmed'?'Verifica prima la tua email. Puoi richiedere un nuovo messaggio nella pagina Accedi.':'Email o password non corrette, oppure accesso temporaneamente non disponibile.'};
  }
  if(!data?.session){
    console.warn('[auth.login.provider]',{category:'missing_session'});
    return {error:'Accesso temporaneamente non disponibile. Riprova.'};
  }
  // Il redirect Next.js lancia un segnale che un catch del form può scambiare
  // per un errore. Restituiamo invece un esito esplicito dopo il login riuscito.
  return {next:'/smista' as const};
}

export async function logoutAction() {
  const supabase = await createClient();
  const {error}=await supabase.auth.signOut();
  if(error)redirect('/?msg=uscita_non_riuscita');
  redirect('/accedi?msg=uscita');
}

export async function recoverAction(form: FormData) {
  const email = asText(form, 'email').toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return {error:'Controlla l’indirizzo email.',field:'email'};
  const origin = process.env.NEXT_PUBLIC_SITE_URL;
  let callback: URL;
  try {
    if(!origin)throw new Error('missing-site-url');
    const site = new URL(origin);
    if(site.username||site.password||(site.protocol!=='https:'&&!(site.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(site.hostname))))throw new Error('invalid-site-url');
    callback=new URL('/auth/callback?next=%2Fnuova-password',site.origin);
  } catch {
    return {error:'Recupero password temporaneamente non disponibile. Contatta la segreteria.'};
  }
  // Non distinguere account esistenti, mancanti o rifiutati dal provider.
  // Non registrare indirizzi email, token o il testo dell'errore del provider.
  try {
    const supabase=await createClient();
    const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:callback.href});
    if(error)console.warn('[auth.recovery] richiesta non completata',{code:typeof error.code==='string'&&/^[a-z0-9_]{1,80}$/.test(error.code)?error.code:'unknown',status:typeof error.status==='number'?error.status:undefined});
  } catch {
    console.warn('[auth.recovery] errore di comunicazione con il servizio di autenticazione');
  }
  return {notice:'Se l’account esiste e l’invio va a buon fine, riceverai un messaggio per recuperare la password. Controlla la posta indesiderata e apri il collegamento nello stesso browser e dispositivo usati per questa richiesta. Se non ricevi il messaggio, verifica l’indirizzo e riprova dopo qualche minuto oppure contatta la segreteria.'};
}

export async function resendVerificationAction(form:FormData){
 const email=asText(form,'email').toLowerCase();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return {error:'Controlla l’indirizzo email.'};
 const callback=signupVerificationCallback(process.env.NEXT_PUBLIC_SITE_URL);
 if(!callback)return {error:'Verifica email temporaneamente non disponibile. Contatta la segreteria.'};
 // Come nel recupero password: identico esito pubblico per tutti gli indirizzi validi.
 await requestSignupVerification(async()=>{
   const supabase=await createClient();
   return supabase.auth.resend({type:'signup',email,options:{emailRedirectTo:callback}});
 },category=>console.warn('[auth.resend.provider]',{category}));
 return {notice:'Se l’account richiede una verifica e l’invio va a buon fine, riceverai un nuovo messaggio. Controlla la posta indesiderata, apri il collegamento nello stesso browser e dispositivo usati per la richiesta e, se necessario, riprova dopo qualche minuto o contatta la segreteria.'};
}

export async function newPasswordAction(form: FormData) {
  const password = passwordText(form, 'password');
  if (password.length < 10 || password !== passwordText(form, 'confirm')) return {error:'La password deve avere almeno 10 caratteri e corrispondere alla conferma.',field:'password'};
  const { supabase } = await requireRegistrationUser();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return {error:'Password non aggiornata. Richiedi un nuovo collegamento di recupero se necessario.'};
  return {next:'/smista' as const};
}

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const canonicalEntityText=(value:string)=>value.trim().replace(/\s+/g,' ');
const normalizedEntityText=(value:string)=>canonicalEntityText(value).toLocaleLowerCase('it-IT');
type EntityResult={id:string;nome:string;comune:string};

export async function searchEntiAppartenenzaAction(form:FormData){
  const {supabase}=await requireRegistrationUser();
  const query=canonicalEntityText(asText(form,'ricerca')).slice(0,100);
  if(/[\u0000-\u001f]/.test(query))return {error:'La ricerca contiene caratteri non validi.'};
  let request=supabase.from('enti_appartenenza').select('id,nome,comune').order('nome',{ascending:true}).limit(8);
  if(query)request=request.ilike('nome',`%${query.replace(/[\\%_]/g,'\\$&')}%`);
  const {data,error}=await request;
  if(error)return {error:'Ricerca enti temporaneamente non disponibile. Riprova.'};
  return {items:(data??[]) as EntityResult[]};
}

export async function createEnteAppartenenzaAction(form:FormData){
  const {supabase,user}=await requireRegistrationUser();
  const nome=canonicalEntityText(asText(form,'nome')).slice(0,161),comune=canonicalEntityText(asText(form,'comune')).slice(0,121);
  if(nome.length<2||nome.length>160||comune.length>120||/[\u0000-\u001f]/.test(nome+comune))return {error:'Inserisci un nome valido di 2–160 caratteri e una località di al massimo 120 caratteri.'};
  const existing=async()=>{
    const {data,error}=await supabase.from('enti_appartenenza').select('id,nome,comune').eq('nome_normalizzato',normalizedEntityText(nome)).eq('comune_normalizzato',normalizedEntityText(comune)).limit(1).maybeSingle();
    return {item:error?null:data as EntityResult|null,error};
  };
  const prior=await existing();
  if(prior.item)return {item:prior.item,created:false};
  if(prior.error)return {error:'Impossibile verificare gli enti già presenti. Riprova.'};
  const {data,error}=await supabase.from('enti_appartenenza').insert({nome,comune,creato_da:user.id}).select('id,nome,comune').single();
  if(!error&&data)return {item:data as EntityResult,created:true};
  if(error?.code==='23505'){
    const duplicate=await existing();
    if(duplicate.item)return {item:duplicate.item,created:false};
  }
  return {error:error?.code==='42501'?'La sessione non è autorizzata a creare enti.':'Ente non creato. Controlla i dati e riprova.'};
}

export async function saveApplicationAction(form: FormData) {
  const { supabase, user, pending } = await requireRegistrationUser();
  if (!user.email_confirmed_at) return {error:'Conferma prima l’indirizzo email.'};
  // A committed submission can lose its HTTP response. Return the existing
  // practice instead of repeating an immutable SQL transition.
  const {data:already,error:alreadyError}=await supabase.from('richieste').select('stato').eq('utente_id',user.id).maybeSingle();
  if(alreadyError)return {error:'Impossibile verificare lo stato della domanda. Riprova.'};
  if(already&&['inviata','in_verifica','approvata','respinta'].includes(already.stato))return {next:already.stato==='inviata'?'/richiesta/stato?msg=inviata':'/richiesta/stato'};
  const birth = asText(form, 'data_nascita');
  const send = asText(form, 'intent') === 'invia';
  if(pending&&!send)return {error:'Per completare la registrazione controlla e invia la domanda.'};
  if(!validBirthDate(birth))return {error:'Data di nascita non valida.',field:'data_nascita'};
  const required = ['nome','cognome','luogo_nascita','indirizzo','cap','comune','telefono'];
  const missing=required.find(k=>asText(form,k).length<(k==='telefono'?5:k==='cap'?4:2));
  if(missing)return {error:'Completa correttamente i dati obbligatori.',field:missing};
  if(asText(form,'cap').length>10)return {error:'Controlla il CAP.',field:'cap'};
  const minor = minorAge(birth);
  if (minor && (['nome_tutore','cognome_tutore'].some(k => asText(form,k).length<2)||!['Madre','Padre','Tutore legale'].includes(asText(form,'parentela_tutore')))) {
    return {error:'Completa correttamente i dati obbligatori, inclusi quelli del tutore se necessario.'};
  }
  const flagStatuto=form.get('flag_statuto')==='on';
  const flagPrivacy=form.get('flag_privacy')==='on';
  if(!flagStatuto||!flagPrivacy)return {error:'Conferma la presa visione di statuto e informativa privacy.'};
  const initialLegal=applicationLegalConfig(user.id);
  const legal=process.env.SESTO_LEGAL_MANAGED==='true'&&!initialLegal.testMode?await (await import('@/lib/legal-documents')).managedLegal(initialLegal):initialLegal;
  if(!legal.configured)return {error:'Registrazione temporaneamente non disponibile: statuto o informativa privacy non configurati. Contatta la segreteria.'};
  if(asText(form,'statuto_versione_vista')!==legal.statutoVersion||asText(form,'privacy_versione_vista')!==legal.privacyVersion||asText(form,'immagini_versione_vista')!==(legal.testMode?'TEST-COLLAUDO-1':versioneImmagini))return {error:'I documenti sono stati aggiornati. Ricarica la domanda e conferma nuovamente la presa visione.'};
  const {data:prior,error:priorError}=await supabase.from('richieste').select('versione_statuto,versione_privacy').eq('utente_id',user.id).maybeSingle();
  if(priorError)return {error:'Impossibile verificare la pratica esistente.'};
  if(prior&&(prior.versione_statuto||prior.versione_privacy)&&isTestApplication(prior)!==legal.testMode)return {error:'Non è possibile convertire una pratica reale in collaudo o viceversa. Contatta la segreteria.'};
  const cf=asText(form,'codice_fiscale').toUpperCase();
  await compilaProvincia(form,'nascita');
  const paese=asText(form,'stato_nascita'),provincia=asText(form,'provincia_nascita').toUpperCase(),sesso=asText(form,'sesso_cf');
  if(!paese||paese.length>100||(provincia&&!/^[A-Z]{2}$/.test(provincia))||(sesso&&!['M','F'].includes(sesso)))return {error:'Completa Stato, provincia e sesso anagrafico.'};
  if(cf&&!validaCF(cf))return {error:'Controlla il formato e il carattere di controllo del codice fiscale.',field:'codice_fiscale'};
  if(cf){const check=await verificaAnagrafica(identityFromForm(form));if(check.status==='mismatch')return {error:check.message,field:'codice_fiscale'};}
  if(send&&!minor){
    const {data:owners,error:ownersError}=await supabase.from('collegamenti_persone').select('persona_id').eq('utente_id',user.id).eq('relazione','titolare');
    if(ownersError)return {error:'Impossibile verificare il collegamento dell’account. Riprova.'};
    const {data:people,error:peopleError}=owners?.length?await supabase.from('persone').select('id,nome,cognome,data_nascita,codice_fiscale').in('id',owners.map(owner=>owner.persona_id)): {data:[],error:null};
    if(peopleError||people?.length!==owners?.length)return {error:'Impossibile verificare la titolarità dell’account. Riprova.'};
    const same=(person:{nome:string;cognome:string;data_nascita:string;codice_fiscale:string|null})=>person.nome.trim().toLowerCase()===asText(form,'nome').toLowerCase()&&person.cognome.trim().toLowerCase()===asText(form,'cognome').toLowerCase()&&person.data_nascita===birth&&(!cf||person.codice_fiscale?.toUpperCase()===cf);
    if(people?.some(person=>!same(person)))return {error:'Questo account è già collegato a una persona diversa. La domanda per un altro adulto richiede un account personale distinto; contatta la segreteria se il collegamento è errato.',field:'nome'};
  }
  const immagini=imageChoice(form);const sceltaAttesa=asText(form,'immagini_scelta_attesa');
  if(!['si','no'].includes(immagini)||!form.has('immagini_scelta_attesa')||(sceltaAttesa&&!/^[1-9]\d{0,18}$/.test(sceltaAttesa)))return {error:'Scelta foto e video non verificabile. Ricarica la domanda.'};
  const enteId=asText(form,'ente_appartenenza_id');
  if(enteId){
    if(!UUID.test(enteId))return {error:'Ente selezionato non valido. Ripeti la ricerca.',field:'ente_appartenenza_ricerca'};
    const {data:ente,error:enteError}=await supabase.from('enti_appartenenza').select('id').eq('id',enteId).maybeSingle();
    if(enteError)return {error:'Impossibile verificare l’ente selezionato. Riprova.'};
    if(!ente)return {error:'L’ente selezionato non è più disponibile. Ripeti la ricerca.',field:'ente_appartenenza_ricerca'};
  }
  const corsoId=asText(form,'corso_edizione_id');
  if(corsoId&&!UUID.test(corsoId))return {error:'Corso selezionato non valido. Ricarica il catalogo e riprova.',field:'corso_edizione_id'};
  const payload = {
    p_nome: asText(form, 'nome'), p_cognome: asText(form, 'cognome'),
    p_data_nascita: birth, p_luogo_nascita: asText(form,'luogo_nascita'),
    p_codice_fiscale: cf, p_indirizzo: asText(form,'indirizzo'),
    p_provincia_nascita:provincia||null,p_stato_nascita:paese,p_sesso_cf:sesso||null,p_emergenza_nome:asText(form,'emergenza_nome'),p_emergenza_telefono:asText(form,'emergenza_telefono'),
    p_cap: asText(form,'cap'), p_comune: asText(form,'comune'), p_telefono: asText(form,'telefono'),
    p_nome_tutore: minor?asText(form,'nome_tutore'):'', p_cognome_tutore: minor?asText(form,'cognome_tutore'):'',
    p_parentela_tutore: minor?asText(form,'parentela_tutore'):'',
    p_flag_statuto:flagStatuto,p_flag_privacy:flagPrivacy,p_flag_immagini:immagini==='si',p_scelta_attesa:sceltaAttesa||null,p_versione_immagini:legal.testMode?'TEST-COLLAUDO-1':versioneImmagini,
    p_versione_statuto:legal.statutoVersion,
    p_versione_privacy:legal.privacyVersion,p_invia:send,
    p_ente_appartenenza_id:enteId||null,
    p_corso_edizione_id:corsoId||null,
  };
  const { error } = await supabase.rpc('salva_domanda_v20', payload);
  if (error) {
    // Non esporre all'utente dettagli SQL o anagrafiche potenzialmente duplicate.
    console.error('salva_domanda_v20 non completata', {code:error.code});
    return {error:error.code==='P3508'?'La scelta foto e video è cambiata. Ricarica la domanda prima di confermarla.':error.code==='P3509'?'Le dichiarazioni di prova e reali non possono essere mescolate.':error.code==='P3427'?'Il corso selezionato non è più disponibile per una nuova scelta. Scegli un altro corso oppure prosegui senza corso.':error.code==='PGRST202'?'Salvataggio temporaneamente non disponibile. Contatta la segreteria.':error.code==='23505'?'Esiste già una pratica con questi dati. Contatta la segreteria.':error.code==='23514'?'Uno o più dati non rispettano i requisiti della domanda.':error.code==='42501'?'La sessione non è autorizzata a salvare questa domanda.': 'Domanda non salvata. Verifica i dati e lo stato della pratica; se persiste, contatta la segreteria.'};
  }
  revalidatePath('/richiesta/stato');
  return {next:`/richiesta/stato?msg=${send ? 'inviata' : 'salvata'}`};
}

export async function takeApplicationAction(form: FormData) {
  const { supabase } = await requireStaff();
  const id = asText(form, 'id');
  const { error } = await supabase.rpc('prendi_in_carico', { p_id: id });
  if (error) go('/gestionale/richieste', 'stato');
  revalidatePath('/gestionale/richieste');
  redirect(`/gestionale/richieste/${id}?msg=presa`);
}

export async function decideApplicationAction(form: FormData): Promise<DecisionResult> {
  const { supabase } = await requireStaff();
  const id = asText(form, 'id');
  const action = asText(form, 'action');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return {error:'Riferimento della pratica non valido.'};
  const message = asText(form,'messaggio');
  const internal = asText(form,'motivo_interno');
  const confirmed = form.get('verifiche_confermate') === 'on';
  const validation = decisionValidation(action,confirmed,message,internal);
  if(validation || !isReviewDecision(action)) return {error:validation??'Seleziona una decisione valida.'};
  const existing=asText(form,'persona_esistente');
  if(action==='approvata'&&existing&&(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(existing)||form.get('collegamento_confermato')!=='on'))return {error:'Conferma esplicitamente il collegamento al socio esistente.'};
  const expected=asText(form,'stato_atteso'),modified=asText(form,'modificato_atteso'),request=asText(form,'richiesta_operazione');
  if(!['inviata','in_verifica'].includes(expected)||!Number.isFinite(Date.parse(modified))||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request))return {error:'Ricarica la pratica: stato o riferimento della decisione non valido.'};
  const {data:receipt,error} = await supabase.rpc('decidi_domanda_sempl', {
    p_id:id,p_stato:expected,p_modificato:modified,p_esito:action,p_messaggio:message||null,p_nota:internal||null,p_conferma:confirmed,p_persona:action==='approvata'&&existing?existing:null,p_richiesta:request,
  });
  if (error) {
    const mapped=error.code==='P3920'?{key:'stato',message:'La pratica è cambiata. Ricarica e verifica i dati prima di decidere.'}:error.code==='P3921'?{key:'richiesta',message:'Riferimento già utilizzato. Ricarica la pratica prima di riprovare.'}:reviewError(error);
    const reference=id.slice(0,8).toUpperCase();
    // Do not log raw SQL errors, application data, consents or internal notes.
    console.error('valuta_domanda non completata',{pratica:reference,esito:action,code:error.code,reason:mapped.key});
    return {error:`${mapped.message} (Pratica ${reference})`};
  }
  if(!receipt||receipt.id!==id||receipt.stato!==(action==='integrazione'?'integrazione_richiesta':action)||(action==='approvata'&&(!receipt.persona_id||!receipt.adesione_id)))return {error:'Esito non verificabile. Ricarica la pratica prima di ripetere l’operazione.'};
  revalidatePath('/gestionale/richieste');
  revalidatePath(`/gestionale/richieste/${id}`);
  revalidatePath('/gestionale/soci');
  revalidatePath('/richiesta/stato');
  return {next:`/gestionale/richieste/${id}?msg=${action}`};
}

// Authenticated lookup on the server, with the same data and algorithm used at submission.
export async function checkIdentityAction(input:Identity):Promise<CFResult>{
 const client=await createClient();const {data:{user}}=await client.auth.getUser();
 if(!user)return {status:'unavailable',code:null,message:'Sessione scaduta: accedi di nuovo.'};
 const identity=Object.fromEntries(identityFields.map(k=>[k,String(input?.[k]??'').trim().slice(0,250)]));
 return verificaAnagrafica(identity);
}
