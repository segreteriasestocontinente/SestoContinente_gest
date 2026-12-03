export const courseTabs=[['panoramica','Panoramica'],['configurazione','Configurazione'],['istruttori','Istruttori'],['allievi','Allievi'],['didattica','Programma didattico'],['lezioni','Lezioni'],['presenze','Presenze'],['brevetti','Brevetti'],['stampe','Documenti e stampe'],['cronologia','Cronologia']] as const;
export type CourseTab=typeof courseTabs[number][0];
const messageTabs:Record<string,CourseTab>={salvato:'configurazione',istruttore:'istruttori',assegnazione:'istruttori',qualifica:'istruttori',responsabile:'istruttori',iscritto:'allievi',direttore:'allievi',gia_iscritto:'allievi',adesione:'allievi',iscrizione:'allievi',lezione_creata:'lezioni',lezione:'lezioni',moduli:'lezioni',moduli_salvati:'lezioni',presenze:'presenze',presenze_salvate:'presenze',programma:'didattica',programma_salvato:'didattica'};
export function courseTab(value?:string,msg?:string,lesson?:string):CourseTab{return courseTabs.find(([key])=>key===value)?.[0]??(msg&&Object.hasOwn(messageTabs,msg)?messageTabs[msg]:lesson?'presenze':'panoramica');}
export function courseViewHref(id:string,tab:CourseTab,msg?:string,lesson?:string){const query=new URLSearchParams({tab});if(msg)query.set('msg',msg);if(lesson)query.set('lezione',lesson);return '/gestionale/corsi/'+encodeURIComponent(id)+'?'+query.toString();}
export const disciplines=['ARA','APNEA','NUOTO_LIBERO'] as const;
export function validDiscipline(value?:string){return disciplines.find(x=>x===value)??'';}
export function validLevel(value?:string){return ['1','2','3','4','5'].includes(value??'')?Number(value):null;}
export function canListCourseStudent(person:{isDirector?:boolean;assignedToEdition?:boolean;isInstructor?:boolean;alreadyEnrolled?:boolean},allowOverride=false){
 return !person.isDirector&&!person.assignedToEdition&&!person.alreadyEnrolled&&(!person.isInstructor||allowOverride);
}
export function enrollmentEligibility(input:{isDirector:boolean;alreadyEnrolled:boolean;eligible:boolean;membership?:string|null;hasValidCard?:boolean;unavailable?:boolean}){
 if(input.isDirector)return 'Istruttore responsabile: non può essere allievo';
 if(input.alreadyEnrolled)return 'Iscrizione già registrata';
 if(input.unavailable)return 'Requisiti non verificabili';
 if(input.eligible)return '';
 if(!input.membership)return 'Adesione assente nella stagione';
 if(input.membership!=='attiva')return 'Adesione non attiva';
 if(!input.hasValidCard)return 'Tesseramento attivo e valido mancante';
 return 'Requisiti attuali non soddisfatti';
}
/** Prenotazione amministrativa, mai autorizzazione alla frequenza.
 * La combinazione istruttore richiede una deroga separata. L’adesione assente non abilita la frequenza. */
export function canReserveCourseStudent(input:{isDirector?:boolean;assignedToEdition?:boolean;isInstructor?:boolean;alreadyEnrolled?:boolean;eligible:boolean;membership?:string|null;unavailable?:boolean},allowInstructor=false,otherRequirements=false){
 return !input.unavailable&&(!input.eligible||otherRequirements)&&canListCourseStudent(input,allowInstructor)&&(input.membership===null||['attiva','da_perfezionare'].includes(input.membership??''));
}
/** Availability of a personal request, not the stricter staff confirmation. */
export function personalEnrollmentAvailability(input:{unavailable:boolean;isDirector:boolean;isInstructor:boolean;hasEligibleMembership:boolean;existingState?:string}):{allowed:boolean;message:string;destination?:'iscrizioni'|'tessere'}{
 if(input.unavailable)return {allowed:false,message:'Requisiti non verificabili. Riprova.'};
 if(input.existingState!==undefined){
  const messages:Record<string,string>={in_attesa:'Richiesta già inviata: in attesa di approvazione.',iscritto:'Iscrizione già confermata.',concluso:'Iscrizione conclusa.',ritirato:'Iscrizione ritirata. Per riprenderla, contatta la segreteria.',respinto:'Richiesta respinta. Per una nuova valutazione, contatta la segreteria.'};
  return {allowed:false,message:Object.hasOwn(messages,input.existingState)?messages[input.existingState]:'Iscrizione già registrata.',destination:'iscrizioni'};
 }
 if(input.isDirector)return {allowed:false,message:'L’istruttore responsabile non può essere allievo dello stesso corso.'};
 if(input.isInstructor)return {allowed:false,message:'Per partecipare come allievo, chiedi alla segreteria una deroga motivata.'};
 if(!input.hasEligibleMembership)return {allowed:false,message:'Non risulta un’adesione utilizzabile per la stagione del corso. Contatta la segreteria per regolarizzarla.',destination:'tessere'};
 return {allowed:true,message:''};
}

/** Closing an edition blocks rescheduling, but must not block cleanup of its unrecorded lessons. */
export function lessonManagementAvailability(input:{failed:boolean;attendances:number|null;cancelled:boolean;editionState?:string|null}){
 const safe=!input.failed&&input.attendances===0&&!input.cancelled;
 const operational=input.editionState==='programmato'||input.editionState==='attivo';
 return {canEdit:safe&&operational,canCancel:safe&&(operational||input.editionState==='annullato')};
}
export function emergencyPair(name:string,phone:string){return (!name&&!phone)||(name.trim().length>=2&&phone.trim().length>=5);}

export async function readCourseChunks<T>(ids:string[],read:(ids:string[],from:number,to:number)=>PromiseLike<{data:T[]|null;error:unknown}>){
 const data:T[]=[];const distinct=[...new Set(ids)];
 for(let start=0;start<distinct.length;start+=100){const group=distinct.slice(start,start+100);for(let from=0;;from+=500){const result=await read(group,from,from+499);if(result.error)return {data:null,error:result.error};data.push(...(result.data??[]));if((result.data??[]).length<500)break;}}
 return {data,error:null};
}

export function legacyCourseTab(hash:string):CourseTab|undefined{
 const key=hash.replace(/^#/,'');if(key==='composizione')return 'lezioni';
 return courseTabs.find(([tab])=>tab===key)?.[0];
}

export function courseListView(value?:string):'schede'|'tabella'{return value==='tabella'?'tabella':'schede';}
/** Presentation only. Never infer availability from an unknown count. */
export function courseCapacity(count:number|null,capacity:number):number|null{
 if(count===null||!Number.isFinite(count)||count<0||!Number.isFinite(capacity)||capacity<=0)return null;
 return Math.min(100,Math.round(count/capacity*100));
}

export function courseDisciplineIcon(value?:string|null):'ara'|'apnea'|'nuoto'|'course'{return value==='ARA'?'ara':value==='APNEA'?'apnea':value==='NUOTO_LIBERO'?'nuoto':'course';}
