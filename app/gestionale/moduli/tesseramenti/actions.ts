'use server';
import {revalidatePath} from 'next/cache';
import {requireStaff,requireAdmin} from '@/lib/security';
import {oggiTessere} from '@/lib/tesseramenti-validita';
import type {RigaRegistrazione,ModificaTessera,Ente,Revisione,ProvaEsterna,RinnovoProgrammatoInput} from './types';
const base='/gestionale/moduli/tesseramenti';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Result={ok:true}|{ok:false;error:string};
const fail=(error:string):Result=>({ok:false,error});
const errors:Record<string,string>={'23505':'Tesseramento o numero già registrato secondo le regole dell’ente.','P3701':'La tessera è stata modificata da un altro operatore. Chiudi e riapri la scheda.','P3702':'Non puoi cambiare il titolare o l’ente della tessera.','P3703':'Controlla ente, numero, adesione e periodo di validità.','P3704':'La richiesta è già stata utilizzata con dati diversi. Verifica l’elenco prima di riprovare.','42501':'Operazione non autorizzata.','23514':'Controlla le date e i campi obbligatori.','40P01':'Conflitto temporaneo. Nessuna modifica confermata. Riprova.','40001':'Conflitto temporaneo. Riprova.'};
const message=(code?:string)=>errors[code??'']??'Salvataggio non verificato. Controlla i dati e riprova senza cambiare la richiesta.';
function date(s:unknown):s is string{return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T12:00:00Z'))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;}
function fields(x:{numero:unknown;emessa:unknown;scade:unknown;stato:unknown;note:unknown}){
 return (x.numero===null||typeof x.numero==='string'&&x.numero.length<=200)&&(x.note===null||typeof x.note==='string'&&x.note.length<=8000)&&date(x.scade)&&(x.emessa===null||date(x.emessa)&&x.emessa<=x.scade)&&typeof x.stato==='string'&&['attiva','da_emettere','sospesa','scaduta'].includes(x.stato)&&(x.stato!=='attiva'||date(x.emessa)&&x.emessa<=oggiTessere());
}
function refresh(){revalidatePath(base);revalidatePath('/gestionale/soci','layout');revalidatePath('/gestionale/corsi','layout');revalidatePath('/area-personale','layout');}
export async function registra(ente:string,righe:RigaRegistrazione[],esterna?:ProvaEsterna):Promise<Result>{
 const {supabase}=await requireStaff();
 if(!uuid.test(ente)||!Array.isArray(righe)||righe.length<1||righe.length>100||righe.some(r=>!r||!uuid.test(r.adesione_id)||!uuid.test(r.richiesta_id)||!fields(r)))return fail('Controlla numero, emissione e scadenza per ogni socio.');
 if(esterna&&(righe.length!==1||righe[0].stato!=='attiva'||!provaValida(esterna)))return fail('Per una tessera esterna serve un’unica tessera attiva e un riscontro verificato.');
 const {error}=esterna?await supabase.rpc('registra_tessera_esterna_riserva',{p_ente:ente,p_riga:righe[0],p_associazione:esterna.associazione.trim(),p_riferimento:esterna.riferimento.trim()}):await supabase.rpc('registra_tesseramenti_p321',{p_ente:ente,p_righe:righe});
 if(error)return fail(message(error.code));refresh();return {ok:true};
}
export async function modifica(x:ModificaTessera):Promise<Result>{
 const {supabase}=await requireStaff();
 if(!x||!uuid.test(x.id)||!uuid.test(x.adesione_id)||!Number.isSafeInteger(x.revisione)||x.revisione<1||typeof x.ente!=='string'||!x.ente.trim()||!fields(x))return fail('Controlla i campi della tessera.');
 const args={p_id:x.id,p_revisione:x.revisione,p_adesione:x.adesione_id,p_ente:x.ente,p_numero:x.numero,p_emessa:x.emessa,p_scade:x.scade,p_note:x.note};
 const {error}=x.rinnovo?await supabase.rpc('rinnova_tesseramento_p321',args):await supabase.rpc('aggiorna_tesseramento_p321',{...args,p_stato:x.stato});
 if(error)return fail(message(error.code));refresh();return {ok:true};
}
export async function leggiStorico(adesione:string):Promise<{ok:true;righe:Revisione[]}|{ok:false;error:string}>{
 const {supabase}=await requireStaff();
 if(!uuid.test(adesione))return {ok:false,error:'Adesione non valida.'};
 const righe:Revisione[]=[];
 for(let offset=0;;offset+=200){
  const r=await supabase.from('tesseramenti_revisioni').select('id,tessera_id,revisione,tipo,registrata_il,dati').eq('adesione_id',adesione).order('registrata_il',{ascending:false}).order('id').range(offset,offset+199);
  if(r.error)return {ok:false,error:'Storico non verificabile. Riprova.'};
  righe.push(...(r.data as Revisione[]));if(r.data.length<200)break;
 }
 return {ok:true,righe};
}
export async function salvaEnte(x:Omit<Ente,'id'>&{id?:string}):Promise<Result & {id?:string}>{
 const {supabase}=await requireAdmin();
 if(!x||typeof x.nome!=='string'||!x.nome.trim()||x.nome.length>200||!['globale','stagione','persona','non_univoco'].includes(x.ambito_numero)||!['manuale','fine_stagione','giorni'].includes(x.regola_scadenza)||[x.numero_obbligatorio,x.numero_case_sensitive,x.attivo,x.predefinito].some(v=>typeof v!=='boolean')||x.predefinito&&!x.attivo||x.id&&!uuid.test(x.id)||x.regola_scadenza==='giorni'&&(!Number.isInteger(x.giorni_validita)||Number(x.giorni_validita)<1||Number(x.giorni_validita)>3660))return fail('Controlla denominazione, numerazione e durata.');
 const data={nome:x.nome.trim(),ambito_numero:x.ambito_numero,numero_obbligatorio:x.numero_obbligatorio,numero_case_sensitive:x.numero_case_sensitive,regola_scadenza:x.regola_scadenza,giorni_validita:x.regola_scadenza==='giorni'?x.giorni_validita:null,attivo:x.attivo,predefinito:x.predefinito};
 const r=x.id?await supabase.from('enti_tesseramento_p321').update(data).eq('id',x.id).select('id').single():await supabase.from('enti_tesseramento_p321').insert(data).select('id').single();
 if(r.error)return fail(r.error.code==='23505'?'Denominazione o ente predefinito già presente.':r.error.code==='P3702'?'Identità e regole di numerazione già utilizzate: non sono modificabili.':message(r.error.code));
 refresh();return {ok:true,id:r.data.id};
}

function provaValida(p:ProvaEsterna){return typeof p?.associazione==='string'&&p.associazione.trim().length>0&&p.associazione.length<=200&&typeof p?.riferimento==='string'&&p.riferimento.trim().length>0&&p.riferimento.length<=500;}
export async function attestaTesseraEsterna(id:string,revisione:number,p:ProvaEsterna):Promise<Result>{
 const {supabase}=await requireStaff();
 if(!uuid.test(id)||!Number.isSafeInteger(revisione)||revisione<1||!provaValida(p))return fail('Completa il riscontro della tessera esterna.');
 const {error}=await supabase.from('attestazioni_tessere_esterne').insert({tessera_id:id,revisione,associazione:p.associazione.trim(),riferimento:p.riferimento.trim()});
 if(error)return fail(message(error.code));refresh();return {ok:true};
}
export async function programmaRinnovo(x:RinnovoProgrammatoInput):Promise<Result>{
 const {supabase}=await requireStaff(),oggi=oggiTessere();
 if(!x||!uuid.test(x.id)||!Number.isSafeInteger(x.revisione)||x.revisione<1||!date(x.emessa)||x.emessa>oggi||!date(x.decorrenza)||x.decorrenza<=oggi||!date(x.scade)||x.scade<x.decorrenza||typeof x.fonte!=='string'||!x.fonte.trim()||x.fonte.length>500||!(x.numero===null||typeof x.numero==='string'&&x.numero.length<=200))return fail('Verifica emissione effettiva, decorrenza futura, scadenza e riscontro documentale.');
 const {error}=await supabase.from('rinnovi_tessere_programmati').insert({tessera_id:x.id,revisione_attesa:x.revisione,numero_tessera:x.numero,emessa_il:x.emessa,decorrenza_il:x.decorrenza,scade_il:x.scade,fonte:x.fonte.trim()});
 if(error)return fail(error.code==='23505'?'Esiste già un rinnovo programmato o da verificare.':message(error.code));refresh();return {ok:true};
}
export async function annullaRinnovoProgrammato(id:string):Promise<Result>{
 const {supabase}=await requireStaff();
 if(!uuid.test(id))return fail('Rinnovo non valido.');
 const {error}=await supabase.rpc('annulla_rinnovo_programmato',{p_id:id});if(error)return fail(message(error.code));refresh();return {ok:true};
}
