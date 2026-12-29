// Archivio ANPR, inclusi omonimi, denominazioni alternative e intervalli storici.
// Rigenerazione e fonte in scripts/aggiorna-comuni.py. Confronto tra date civili inclusive.
import rows from './comuni-anpr.json';
export type TipoComune='nascita'|'residenza';
const key=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').trim().toUpperCase().replace(/[’‘`´']/g,'').replace(/[\s-]+/g,' ');
export function italiano(s:string){return ['','IT','ITALIA'].includes(key(s));}
export function campiComune(tipo:TipoComune){
 return tipo==='nascita'?{comune:'luogo_nascita',provincia:'provincia_nascita',stato:'stato_nascita'}:{comune:'comune',provincia:'provincia_residenza',stato:'stato_residenza'};
}
type Place={name:string;province:string;code:string;from:string;to:string};
const places=new Map<string,Place[]>();
for(const [from,to,province,code,name,...aliases] of rows){
 const place={name,province,code,from,to};
 for(const n of new Set([name,...aliases].map(key))){
  const list=places.get(n)??[];list.push(place);places.set(n,list);
 }
}
function day(tipo:TipoComune,birth:string){
 return tipo==='residenza'?new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date()):birth;
}
function matches(name:string,date:string){
 if(places.size<7800)throw Error('Archivio incompleto');
 return (places.get(key(name))??[]).filter(p=>!date||(p.from<=date&&date<=p.to));
}
export async function cercaProvince(comune:string,stato:string,tipo:TipoComune,dataNascita=''){
 if(!comune||comune.length>150||!italiano(stato))return [];
 return [...new Set(matches(comune,day(tipo,dataNascita)).map(p=>p.province))].sort();
}
export function suggerimenti(name:string,tipo:TipoComune,birth:string){
 const prefix=key(name),date=day(tipo,birth),options=new Map<string,{name:string;province:string}>();
 if(prefix.length<2)return [];
 for(const [n,list] of places){
  if(!n.startsWith(prefix))continue;
  for(const p of list)if(!date||(p.from<=date&&date<=p.to))options.set(p.name+' '+p.province,{name:p.name,province:p.province});
  if(options.size>=10)break;
 }
 return [...options.values()];
}
export async function codiceLuogo(name:string,province:string,country:string,birth:string){
 if(italiano(country)){
  const found=matches(name,birth).filter(p=>p.province===province);
  if(found.some(p=>p.code==='ND'))throw Error('Codice storico non disponibile');
  const codes=new Set(found.map(p=>p.code));
  return codes.size===1?found[0].code:null;
 }
 const {default:connector}=await import('@marketto/belfiore-connector-embedded');
 const states=await connector.countries?.toArray();
 if(!states?.length)throw Error('Archivio Stati non disponibile');
 const iso=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
 const codes=new Set(states.filter(p=>key(p.name)===key(country)&&p.belfioreCode.startsWith('Z')&&
  (!p.creationDate||iso(p.creationDate)<=birth)&&(!p.expirationDate||iso(p.expirationDate)>=birth)).map(p=>p.belfioreCode));
 return codes.size===1?[...codes][0]:null;
}
export async function compilaProvincia(form:FormData,tipo:TipoComune){
 const fields=campiComune(tipo),read=(k:string)=>String(form.get(k)??'').trim();
 if(read(fields.provincia))return;
 const options=await cercaProvince(read(fields.comune),read(fields.stato),tipo,read('data_nascita'));
 if(options.length===1)form.set(fields.provincia,options[0]);
}
export async function verificaComune(form:FormData,tipo:TipoComune,previous?:Record<string,unknown>|null){
 const f=campiComune(tipo),read=(k:string)=>String(form.get(k)??'').trim();
 const town=read(f.comune),country=read(f.stato),province=read(f.provincia),birth=read('data_nascita');
 const residence=tipo==='residenza';
 const keys=residence?[...Object.values(f),'indirizzo','civico','cap']:[...Object.values(f),'data_nascita'];
 if(previous&&keys.every(k=>read(k).toUpperCase()===String(previous[k]??'').trim().toUpperCase()))return;
 if(!italiano(country)){
  if(province&&province!=='EE')return {field:f.provincia,error:'Per l’estero indica EE oppure lascia vuota la provincia.'};
  return;
 }
 if(!town&&!province&&(!residence||!['indirizzo','cap','civico'].some(k=>read(k))))return;
 try{
  const options=await cercaProvince(town,country,tipo,birth);
  if(!options.length)return {field:f.comune,error:'Comune non valido. Inserisci il nome completo e controlla la data e lo Stato.'};
  if(!province&&options.length===1)form.set(f.provincia,options[0]);
  if(!options.includes(read(f.provincia)))return {field:f.provincia,error:'Seleziona la provincia del comune indicato ('+options.join(', ')+').'};
  if(!country)form.set(f.stato,'ITALIA');
 }catch{return {field:f.comune,error:'Archivio dei comuni non disponibile. Riprova tra poco.'};}
}

// Il modello storico contiene la provincia di residenza ma non il comune.
const siglePerData=new Map<string,Set<string>>();
export function siglaValida(sigla:string,stato:string,tipo:TipoComune,nascita=''){
 if(!sigla)return true;
 if(!italiano(stato))return sigla==='EE';
 const data=day(tipo,nascita);
 const cache=tipo==='residenza'||!data;
 let sigle=cache?siglePerData.get(data):undefined;
 if(!sigle){
  sigle=new Set(rows.filter(([da,a])=>!data||(da<=data&&data<=a)).map(r=>r[2]));
  if(cache)siglePerData.set(data,sigle);
 }
 return sigla!=='EE'&&sigle.has(sigla);
}
