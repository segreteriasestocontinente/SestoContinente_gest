import {codiceLuogo,italiano,siglaValida,verificaComune} from './province-comuni';
import {verificaCFStorico} from './codice-fiscale';

export async function verificaRigaSocio(r:Record<string,string>){
 const errori:string[]=[];
 const data=r.data_nascita,stato=r.stato_nascita,comune=r.luogo_nascita;
 const it=italiano(stato);
 try{
  if(!siglaValida(r.provincia_residenza,r.stato_residenza,'residenza'))errori.push('Provincia di residenza non valida per lo Stato indicato');
  if(it&&comune){
   const f=new FormData();
   for(const k of ['luogo_nascita','provincia_nascita','data_nascita','stato_nascita'])f.set(k,r[k]||'');
   const issue=await verificaComune(f,'nascita');
   if(issue)errori.push(issue.error);
   else r.provincia_nascita=String(f.get('provincia_nascita'));
  }else if(!siglaValida(r.provincia_nascita,stato,'nascita',data))errori.push('Provincia di nascita non valida per data e Stato');
  let codice:string|null=null;
  if((it&&comune)||!it){
   if(!it&&!data)errori.push('Per verificare lo Stato estero occorre la data di nascita');
   else if(!errori.length){
    codice=await codiceLuogo(comune,r.provincia_nascita,stato,data);
    if(!codice)errori.push('Luogo di nascita non identificato univocamente. Verifica data e Stato.');
   }
  }
  const cf=verificaCFStorico(r.codice_fiscale,r.nome,r.cognome,data,codice);
  if(cf)errori.push(cf);
 }catch{errori.push('Archivio dei luoghi non disponibile. Riprova prima di importare.');}
 return errori;
}
