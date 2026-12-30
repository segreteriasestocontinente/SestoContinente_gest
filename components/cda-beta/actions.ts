'use server';
import {randomUUID} from 'node:crypto';
import {generateVersion} from '@/lib/cda-generate';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {cdaClient,UUID,ROOT,PERSONAL} from '@/lib/cda-beta';
const value=(f:FormData,k:string,max=500)=>{const v=f.get(k);if(typeof v!=='string'||v.length>max)throw new Error('Campo non valido');return v.trim()};
const opt=(f:FormData,k:string,max=500)=>f.has(k)?value(f,k,max):'';
const id=(f:FormData,k:string)=>{const v=value(f,k,36);if(!UUID.test(v))throw new Error('ID non valido');return v};
const optionalId=(f:FormData,k:string)=>{const v=opt(f,k,36);if(v&&!UUID.test(v))throw new Error('ID non valido');return v};
const choice=(f:FormData,k:string,values:string[])=>{const v=value(f,k,40);if(!values.includes(v))throw new Error('Scelta non valida');return v};
const date=(f:FormData,k:string,optional=false)=>{const v=opt(f,k,10);if(!v&&optional)return '';const d=new Date(v+'T12:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==v)throw new Error('Data non valida');return v};
const time=(f:FormData,k:string)=>{const v=value(f,k,5);if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(v))throw new Error('Ora non valida');return v};
function selected(f:FormData,k:string,max:number){const a=f.getAll(k);if(a.length>max||a.some(x=>typeof x!=='string'||!UUID.test(x))||new Set(a).size!==a.length)throw new Error('Selezione non valida');return a as string[]}
export async function cdaAction(f:FormData){
 const call=await cdaClient();let dest=ROOT+'?tab=sedute';let ok=false;let failed='errore';
 try{
  const op=value(f,'op',40);let a:Record<string,unknown>={};
  if(op==='crea_mandato'||op==='crea_carica'||op==='documenta_qualifica'){
   const back=optionalId(f,'ritorno');dest=ROOT+(back?(op==='crea_carica'?'?tab=sedute&id=':'?tab=mandati&ritorno=')+back:'?tab=mandati');a={persona_id:id(f,'persona_id')};
   if(op==='documenta_qualifica')Object.assign(a,{ammessa_il:date(f,'ammessa_il',true),evidenza_ref:value(f,'evidenza_ref')});
   else Object.assign(a,{dal:date(f,'dal'),al:date(f,'al',op==='crea_carica'),atto_ref:value(f,'atto_ref')});
   if(op==='crea_carica')Object.assign(a,{carica:choice(f,'carica',['presidente','vicepresidente','segretario','tesoriere']),mandato_id:optionalId(f,'mandato_id')});
  }else if(op==='cessa_mandato'||op==='cessa_qualifica'){
   dest=ROOT+'?tab='+(op==='cessa_mandato'?'mandati':'libro');
   if(f.get('conferma')!=='1')throw new Error('Decisione documentata da confermare');
   a={id:id(f,'id'),data:date(f,'data'),atto_ref:value(f,'atto_ref'),conferma:true};
   if(op==='cessa_mandato')a.motivo=value(f,'motivo');
   else Object.assign(a,{causa:choice(f,'causa',['recesso','esclusione','morosita','decesso','rettifica']),comunicata_il:date(f,'comunicata_il',true),ricorso_verificato:f.get('ricorso_verificato')==='1'});
  }else if(op==='classifica'){
   dest=ROOT+'?tab=pratiche';a={adesione_id:id(f,'adesione_id'),categoria:choice(f,'categoria',['nuova_online','nuova_manualizzata','rinnovo','storica']),evidenza_ref:value(f,'evidenza_ref'),presentata_il:date(f,'presentata_il',true),richiesta_id:optionalId(f,'richiesta_id')};
  }else if(op==='crea_seduta'){
   failed='periodo';a={bozza_id:id(f,'bozza_id'),data_seduta:date(f,'data_seduta'),modalita:choice(f,'modalita',['presenza','telematica','mista']),luogo:opt(f,'luogo'),periodo_dal:date(f,'periodo_dal',true),periodo_al:date(f,'periodo_al',true),eletti:Number(choice(f,'eletti',['3','5','7'])),verifica_ref:value(f,'verifica_ref')};
  }else if(op==='convoca_seduta'||op==='annulla_seduta'){
   const sid=id(f,'id');dest=ROOT+'?tab=sedute&id='+sid;
   a={id:sid,atto_ref:value(f,'atto_ref'),conferma:f.get('conferma')==='1'};
  }else if(op==='salva_presenze'){
   const sid=id(f,'id');dest=ROOT+'?tab=sedute&id='+sid;
   const chair=id(f,'presiede'),secretary=id(f,'verbalizza');
   const p=selected(f,'persona',30).flatMap(pid=>{const status=opt(f,'presence_'+pid,30);if(!status)return [];if(!['presente','assente','assente_giustificato','invitato'].includes(status))throw new Error('Presenza non valida');return [{persona_id:pid,presenza:status,presiede:pid===chair,verbalizza:pid===secretary}]});
   if(!p.some(x=>x.presiede&&x.presenza==='presente')||!p.some(x=>x.verbalizza&&x.presenza==='presente'))throw new Error('Presidenza/segretario assenti');
   a={id:sid,presenze:p};
  }else if(op==='apri_seduta'||op==='chiudi_seduta'){
   const sid=id(f,'id');dest=ROOT+'?tab=sedute&id='+sid;a={id:sid,ora:time(f,'ora')};
  }else if(op==='riserva_ammissioni'||op==='rilascia_ammissione'){
   const sid=id(f,'seduta_id');dest=ROOT+'?tab=sedute&id='+sid;
   if(f.get('conferma')!=='1')throw new Error('Conferma necessaria');
   if(op==='riserva_ammissioni'){
    failed='agenda';const ids=selected(f,'adesione',100);if(!ids.length)throw new Error('Selezionare almeno una domanda');
    const elenco=ids.map(ad=>{const impronta=value(f,'impronta_'+ad,64);if(!/^[a-f0-9]{64}$/.test(impronta))throw new Error('Impronta non valida');return {id:ad,arretrata:f.get('arretrata_'+ad)==='1',richiesta_id:id(f,'richiesta_'+ad),impronta}});
    a={seduta_id:sid,elenco,conferma:true};
   }else a={seduta_id:sid,adesione_id:id(f,'adesione_id'),conferma:true};
  }else if(op==='delibera'){
   const sid=id(f,'id');dest=ROOT+'?tab=sedute&id='+sid;
   if(f.get('conferma')!=='1')throw new Error('Confermare gli esiti effettivi');
   failed='voti';const joint=f.get('cumulativa')==='1';const voters=selected(f,'votante',7),ids=selected(f,'adesione',100);if(!voters.length||!ids.length)throw new Error('Voti o domande assenti');
   const esiti=ids.map(ad=>({adesione_id:ad,esito:joint?'ammessa':choice(f,'esito_'+ad,['ammessa','respinta','rinviata']),motivazione:joint?'':opt(f,'motivo_'+ad,2000),voti:Object.fromEntries(voters.map(p=>[p,choice(f,'voto_'+(joint?'gruppo':ad)+'_'+p,['favorevole','contrario','astenuto'])]))}));
   a={seduta_id:sid,operazione_id:id(f,'operazione_id'),esiti,conferma:true,modo:choice(f,'modo',['in_seduta','seduta_gia_avvenuta']),atto_ref:value(f,'atto_ref',500)};
  }else if(op==='prepara_avvisi'){dest=ROOT+'?tab=morosita'}
  else if(op==='ricorso_online'){dest=PERSONAL+'?tab=rigetti';a={esito_id:id(f,'esito_id'),testo:value(f,'testo',10000)}}
  else if(op==='ricorso_scritto'){dest=ROOT+'?tab=ricorsi';a={esito_id:id(f,'esito_id'),testo:value(f,'testo',10000),documento_ref:value(f,'documento_ref')}}
  else if(op==='esito_ricorso'){dest=ROOT+'?tab=ricorsi';a={id:id(f,'id'),decisione:choice(f,'decisione',['accolto','respinto']),data_assemblea:date(f,'data_assemblea'),atto_ref:value(f,'atto_ref')}}
  else throw new Error('Operazione non prevista');
  const r=await call(op,a);
  if(op==='chiudi_seduta'){
   failed='documenti';
   await generateVersion(String(a.id),randomUUID(),'','');
  }
  if(op==='crea_seduta'&&typeof r.id==='string'&&UUID.test(r.id))dest=ROOT+'?tab=sedute&id='+r.id;ok=true;
 }catch{/* Non mostrare dettagli SQL, JWT o dati associativi. */}
 revalidatePath('/gestionale/richieste');revalidatePath('/gestionale/soci','layout');revalidatePath('/area-personale','layout');revalidatePath('/richiesta/stato');revalidatePath(ROOT);revalidatePath(PERSONAL);
 redirect(dest+'&msg='+(ok?'ok':failed));
}
