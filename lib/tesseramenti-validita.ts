export type TesseraValidita={stato:string;emessa_il?:string|null;scade_il?:string|null;numero_tessera?:string|null;numero_obbligatorio_snapshot?:boolean|null};
export function statoTessera(t:TesseraValidita,oggi:string):string{
 if(t.stato==='sospesa'||t.stato==='da_emettere')return t.stato;
 if(!t.scade_il)return 'non_verificabile';
 if(t.stato==='scaduta'||t.scade_il<oggi)return 'scaduta';
 if(t.stato!=='attiva')return 'non_verificabile';
 if(!t.emessa_il||(t.numero_obbligatorio_snapshot!==false&&!t.numero_tessera?.trim()))return 'non_verificabile';
 if(t.emessa_il>oggi)return 'non_ancora_valida';
 const limite=new Date(oggi+'T12:00:00Z');limite.setUTCDate(limite.getUTCDate()+30);
 return t.scade_il<=limite.toISOString().slice(0,10)?'in_scadenza':'valida';
}
/** Shares the register's effective validity semantics; expiring cards are still valid. */
export function tesseraValida(t:TesseraValidita,oggi:string):boolean{
 const stato=statoTessera(t,oggi);return stato==='valida'||stato==='in_scadenza';
}
const labels:Record<string,string>={valida:'Valida',in_scadenza:'In scadenza',scaduta:'Scaduta',sospesa:'Sospesa',da_emettere:'Da emettere',non_ancora_valida:'Non ancora valida',non_verificabile:'Non verificabile'};
export const tesseraLabel=(s:string)=>labels[s]??'Non verificabile';
export const tesseraTone=(s:string):'success'|'warning'|'danger'|'neutral'=>s==='valida'?'success':s==='scaduta'||s==='sospesa'?'danger':s==='in_scadenza'||s==='da_emettere'||s==='non_ancora_valida'?'warning':'neutral';
export function oggiTessere(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
