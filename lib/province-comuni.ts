// Lookup locale: riutilizza il dataset Belfiore incluso nelle dipendenze.
export type TipoComune='nascita'|'residenza';
const normalizza=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase().replace(/\s+/g,' ').replace(/[’‘]/g,"'");
export function campiComune(tipo:TipoComune){
 return tipo==='nascita'?{comune:'luogo_nascita',provincia:'provincia_nascita',stato:'stato_nascita'}:{comune:'comune',provincia:'provincia_residenza',stato:'stato_residenza'};
}
type Luogo={name:string;province:string;creationDate?:Date;expirationDate?:Date};
let archivio:Promise<Luogo[]>|undefined;
async function carica(){
 if(!archivio)archivio=import('@marketto/belfiore-connector-embedded').then(async({default:connector})=>{
  const places=await connector.cities?.toArray()??[];
  return places.filter((p):p is typeof p&{province:string}=>'province' in p&&typeof p.province==='string'&&/^[A-Z]{2}$/.test(p.province)&&p.province!=='EE');
 }).catch(e=>{archivio=undefined;throw e;});
 return archivio;
}
const giorno=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
export async function cercaProvince(comune:string,stato:string,tipo:TipoComune,dataNascita=''):Promise<string[]>{
 const nome=normalizza(comune),paese=normalizza(stato);
 if(!nome||nome.length>150||(paese&&paese!=='ITALIA'&&paese!=='IT'))return [];
 const data=tipo==='residenza'?giorno(new Date()):/^\d{4}-\d{2}-\d{2}$/.test(dataNascita)?dataNascita:'';
 const matches=(await carica()).filter(p=>normalizza(p.name)===nome&&(!data||((!p.creationDate||giorno(p.creationDate)<=data)&&(!p.expirationDate||giorno(p.expirationDate)>=data))));
 return [...new Set(matches.map(p=>p.province))].sort();
}
export async function compilaProvincia(form:FormData,tipo:TipoComune){
 const fields=campiComune(tipo),read=(k:string)=>String(form.get(k)??'').trim();
 if(read(fields.provincia))return;
 try{const choices=await cercaProvince(read(fields.comune),read(fields.stato),tipo,read('data_nascita'));if(choices.length===1)form.set(fields.provincia,choices[0]);}catch{/* Un archivio non disponibile non deve sovrascrivere dati o impedire la correzione manuale. */}
}
