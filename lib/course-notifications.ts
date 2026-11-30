/** Only our internal cancellation reference format is accepted; never navigate to arbitrary URLs. */
export function cancelledCourseId(n:{tipo:string;riferimento?:string|null}):string|null{
 if(n.tipo!=='calendario'||typeof n.riferimento!=='string')return null;
 const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
 return new RegExp('^('+uuid+'):corso_annullato(?::'+uuid+')?$','i').exec(n.riferimento)?.[1]??null;
}
export function cancellationLinks(n:{tipo:string;riferimento?:string|null},roles:readonly string[],personal=false){
 const id=cancelledCourseId(n);if(!id)return [];
 const links:{href:string;label:string}[]=[];
 if(!personal&&roles.some(r=>r==='amministratore'||r==='segreteria'))links.push({href:'/gestionale/corsi/'+id+'?tab=configurazione',label:'Apri il corso'});
 if(!personal&&roles.includes('istruttore'))links.push({href:'/istruttore?tab=lezioni&edizione='+id,label:'Consulta le lezioni come istruttore'});
 if(personal||roles.some(r=>r==='socio'||r==='tutore'))links.push({href:'/area-personale/corsi?tab=iscrizioni',label:'Consulta le tue iscrizioni'});
 return links;
}
