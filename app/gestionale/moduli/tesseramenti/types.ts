import {statoTessera} from '@/lib/tesseramenti-validita';
export type Ente={id:string;nome:string;ambito_numero:'globale'|'stagione'|'persona'|'non_univoco';numero_obbligatorio:boolean;numero_case_sensitive:boolean;regola_scadenza:'manuale'|'fine_stagione'|'giorni';giorni_validita:number|null;attivo:boolean;predefinito:boolean};
export type Stagione={id:string;nome:string;dal:string;al:string;attiva:boolean};
export type ProvaEsterna={associazione:string;riferimento:string};
export type RinnovoProgrammatoInput={id:string;revisione:number;numero:string|null;emessa:string;decorrenza:string;scade:string;fonte:string};
export type RinnovoProgrammato={id:string;decorrenza_il:string;scade_il:string;stato:string;fonte:string;revisione_attesa:number};
export type AttestazioneEsterna=ProvaEsterna&{id:string;revisione:number;verificata_il:string};
export type Tessera={id:string;adesione_id:string;ente_id:string|null;ente:string;numero_tessera:string|null;emessa_il:string|null;scade_il:string;stato:string;note:string|null;revisione:number;numero_obbligatorio_snapshot:boolean;rinnovi_tessere_programmati?:RinnovoProgrammato[];attestazioni_tessere_esterne?:AttestazioneEsterna[]};
export type Adesione={id:string;persona_id:string;stato:string;nome:string;cognome:string;tesseramenti:Tessera[]};
export type Revisione={id:string;tessera_id:string;revisione:number;tipo:string;registrata_il:string;dati:Partial<Tessera>};
export type RegistroInput={righe:Adesione[];enti:Ente[];stagioni:Stagione[];stagione:Stagione;oggi:string;admin:boolean;initialPerson:string;initialAdhesion:string;initialEdit:string;initialNew:boolean;initialQuery:string};
export type RigaRegistrazione={richiesta_id:string;adesione_id:string;numero:string|null;emessa:string|null;scade:string;stato:string;note:string|null};
export type ModificaTessera={id:string;revisione:number;adesione_id:string;ente:string;numero:string|null;emessa:string|null;scade:string;stato:string;note:string|null;rinnovo:boolean};
export const normalizzaEnte=(s:string)=>s.trim().replace(/\s+/g,' ').toLocaleLowerCase('it');
export const stessaTessera=(t:Tessera,e:Ente)=>t.ente_id===e.id||(!t.ente_id&&normalizzaEnte(t.ente)===normalizzaEnte(e.nome));
export const registrabile=(a:Adesione,e:Ente)=>e.attivo&&['attiva','da_perfezionare'].includes(a.stato)&&!a.tesseramenti.some(t=>stessaTessera(t,e));
export const nominativo=(a:Adesione)=>a.cognome+' '+a.nome;
export const categoria=(a:Adesione,oggi:string,ente?:Ente)=>{
 const cards=ente?a.tesseramenti.filter(t=>stessaTessera(t,ente)):a.tesseramenti;
 if(!['attiva','da_perfezionare'].includes(a.stato))return 'altro';
 if(!cards.length)return 'mancante';
 const states=cards.map(t=>statoTessera(t,oggi));
 if(states.includes('scaduta'))return 'scaduta';
 if(states.some(s=>!['valida','in_scadenza'].includes(s)))return 'verifica';
 if(states.includes('in_scadenza'))return 'in_scadenza';
 return 'valida';
};
export function scadenzaSuggerita(e:Ente|undefined,emessa:string,season:Stagione){
 if(e?.regola_scadenza==='fine_stagione')return season.al;
 if(e?.regola_scadenza==='giorni'&&e.giorni_validita&&/^\d{4}-\d{2}-\d{2}$/.test(emessa)){
  const d=new Date(emessa+'T12:00:00Z');if(!Number.isFinite(d.getTime()))return '';
  d.setUTCDate(d.getUTCDate()+e.giorni_validita-1);return d.toISOString().slice(0,10);
 }
 return '';
}
export const csvCell=(value:unknown)=>{let s=String(value??'');if(/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
