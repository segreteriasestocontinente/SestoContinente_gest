import {createHash} from 'node:crypto';
/** The exact fields the guided member editor can overwrite, including identity validation metadata. */
export const memberEditFields=['nome','cognome','data_nascita','luogo_nascita','codice_fiscale','indirizzo','civico','cap','comune','email','telefono','provincia_nascita','stato_nascita','provincia_residenza','stato_residenza','sesso_cf','codice_catastale_nascita','cf_omocodia_verificata','cf_override_motivo'] as const;
export type MemberEditField=typeof memberEditFields[number];
export type MemberEditState=Record<MemberEditField,string|boolean|null>;
export function memberEditDigest(id:string,state:MemberEditState){
 return createHash('sha256').update(JSON.stringify([id,...memberEditFields.map(key=>state[key])])).digest('hex');
}
