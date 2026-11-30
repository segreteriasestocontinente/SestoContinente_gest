import {createHash} from 'node:crypto';
export function cdaReservation(actor:string,operation:'nuovo'|'modifica'|'sostituzione',target:string,previous:string,info:{data:string;oggetto:string;tipo?:string},bytes:Buffer){
 const key=createHash('sha256').update(JSON.stringify(['cda-p322-v1',actor,operation,target,previous,info.data,info.oggetto,info.tipo??''])).update(bytes).digest('hex');
 const h=key.slice(0,12)+'4'+key.slice(13,16)+'8'+key.slice(17,32);
 const uuid=h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
 const verbale_id=operation==='modifica'?target:uuid;
 const percorso_docx=verbale_id+'/'+(operation==='modifica'?'revisione-'+uuid+'.docx':'bozza.docx');
 return {id:key,verbale_id,percorso_docx,operazione:operation,creato_da:actor};
}
