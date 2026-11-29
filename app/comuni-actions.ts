'use server';
import {cercaProvince,type TipoComune} from '@/lib/province-comuni';
export async function cercaProvinceAction(comune:string,stato:string,tipo:TipoComune,dataNascita:string){
 if(typeof comune!=='string'||typeof stato!=='string'||typeof dataNascita!=='string'||!['nascita','residenza'].includes(tipo)||comune.length>150||stato.length>100||dataNascita.length>10)return [];
 return cercaProvince(comune,stato,tipo,dataNascita);
}
