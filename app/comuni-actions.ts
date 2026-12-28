'use server';
import {cercaProvince,suggerimenti,italiano,type TipoComune} from '@/lib/province-comuni';
export async function cercaProvinceAction(comune:string,stato:string,tipo:TipoComune,dataNascita:string){
 if(typeof comune!=='string'||typeof stato!=='string'||typeof dataNascita!=='string'||!['nascita','residenza'].includes(tipo)||comune.length>150||stato.length>100||dataNascita.length>10||!italiano(stato))return {province:[],options:[]};
 return {province:await cercaProvince(comune,stato,tipo,dataNascita),options:suggerimenti(comune,tipo,dataNascita)};
}
