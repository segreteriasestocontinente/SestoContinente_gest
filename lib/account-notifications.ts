/** Group presentation, without changing event identity or generating new notifications. */
export function notificationTopic(tipo:string){
 if(['calendario','inizio_corso','riserva_corso'].includes(tipo))return 'Corsi e calendario';
 if(['certificato_medico','sollecito_certificato','brevetto','tesseramento'].includes(tipo))return 'Documenti e requisiti';
 if(['quota_associativa','quota_corso'].includes(tipo))return 'Quote e pagamenti';
 return 'Comunicazioni associative';
}
export function groupNotifications<T extends {id:string;tipo:string}>(rows:readonly T[]){
 const groups=new Map<string,T[]>(),seen=new Set<string>();
 for(const row of rows){if(seen.has(row.id))continue;seen.add(row.id);const topic=notificationTopic(row.tipo);const items=groups.get(topic)??[];items.push(row);groups.set(topic,items);}
 return Array.from(groups,([topic,items])=>({topic,items}));
}
export function personalNotificationDestination(tipo:string):{href:string;label:string}|null{
 switch(tipo){
 case 'sollecito_certificato':case 'certificato_medico':return {href:'/area-personale/certificato',label:'Consulta il certificato medico'};
 case 'riserva_corso':return {href:'/area-personale/corsi?tab=iscrizioni',label:'Verifica i requisiti del corso'};
 case 'calendario':case 'inizio_corso':return {href:'/area-personale/calendario',label:'Apri calendario personale'};
 case 'quota_associativa':case 'quota_corso':return {href:'/area-personale?tab=quote',label:'Consulta quote e saldi'};
 case 'tesseramento':return {href:'/area-personale?tab=tessere',label:'Consulta le tessere'};
 case 'brevetto':return {href:'/area-personale?tab=brevetti',label:'Consulta i brevetti'};
 default:return null;
 }
}
/** User metadata is only an account-owned delivery preference, not an authorization claim. */
export function automaticEmailAllowed(metadata:Record<string,unknown>|null|undefined,created:string){
 if(metadata?.sc_auto_email===false)return false;
 const since=metadata?.sc_auto_email_since;
 if(typeof since==='string'&&Number.isFinite(Date.parse(since)))return Date.parse(created)>=Date.parse(since);
 return true;
}
export const externalNotificationSubject='Nuova comunicazione nel gestionale Sesto Continente';
export const externalNotificationBody='Hai una comunicazione nel gestionale. Accedi alla tua area riservata per consultarla.';
