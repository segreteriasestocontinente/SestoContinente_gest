// Regole pure per la riserva: una prova assente o non verificabile non diventa mai idoneità.
import {isCalendarDate} from './course-tools';
export type Card={ente_id:string|null;stato:string;emessa_il:string|null;scade_il:string|null;numero_tessera:string|null;numero_obbligatorio_snapshot:boolean|null};
export type Medical={id:string;documento_id:string|null;esito_verifica:string|null;idoneita_verificata:boolean;rilasciato_il:string|null;scade_il:string|null;creato_il:string};
export type Patent={titolo:string;origine:string;stato_verifica:string|null;ottenuto_il:string|null;scade_il:string|null};
export type Rules={issuerId:string;minimumAge:number;medicalRequired:boolean;acceptedPatents:readonly string[];verified:boolean};
export type EligibilityInput={
 today:string;courseStart:string;courseEnd:string;courseState:string;firstLessonDay?:string|null;activityDay?:string;
 administrativeState:string;membership:string|null;birthDate:string|null;
 cards:readonly Card[];medical:readonly Medical[];patents:readonly Patent[];
 privacyVerified:boolean;guardianAuthorizationVerified:boolean;lateEntryApproved:boolean;
 rules:Rules|null;readError?:boolean;activated?:boolean;
};
export type Block='dati_non_verificabili'|'regole_non_configurate'|'corso_non_operativo'|'adesione'|'tesseramento'|'eta_non_verificata'|'eta_minima'|'certificato_medico'|'brevetto_propedeutico'|'privacy'|'tutore'|'ingresso_tardivo';
const day=(x:string|null|undefined):x is string=>Boolean(x&&isCalendarDate(x));
function age(birth:string,on:string){
 let years=Number(on.slice(0,4))-Number(birth.slice(0,4));
 if(on.slice(5)<birth.slice(5))years--;
 return years;
}
export function cardCoversDay(card:Card,issuerId:string,dayToCover:string,knownToday:string){
 return card.ente_id===issuerId&&card.stato==='attiva'&&day(card.emessa_il)&&day(card.scade_il)&&card.emessa_il<=knownToday&&card.emessa_il<=dayToCover&&card.scade_il>=dayToCover&&
 (card.numero_obbligatorio_snapshot===false||Boolean(card.numero_tessera?.trim()));
}
function medicalCoversDay(records:readonly Medical[],target:string,today:string){
 // Il documento più recente prevale: non recuperare un vecchio certificato per aggirare un esito negativo.
 const latest=[...records].filter(c=>c.documento_id).sort((a,b)=>b.creato_il.localeCompare(a.creato_il)||b.id.localeCompare(a.id))[0];
 return Boolean(latest&&latest.idoneita_verificata&&latest.esito_verifica==='valido'&&day(latest.rilasciato_il)&&day(latest.scade_il)&&latest.rilasciato_il<=today&&latest.rilasciato_il<=target&&latest.scade_il>=target);
}
function patentCoversDay(records:readonly Patent[],accepted:readonly string[],target:string,today:string){
 if(!accepted.length)return true;
 return records.some(p=>accepted.includes(p.titolo)&&['interno','esterno'].includes(p.origine)&&p.stato_verifica==='verificato'&&day(p.ottenuto_il)&&p.ottenuto_il<=today&&p.ottenuto_il<=target&&(p.scade_il===null||day(p.scade_il)&&p.scade_il>=target));
}
export function evaluateCourseReservation(input:EligibilityInput){
 const blocks:Block[]=[],warnings:string[]=[];
 const {rules,today,courseStart,courseEnd}=input;
 const start=day(input.firstLessonDay)&&input.firstLessonDay<courseStart?input.firstLessonDay:courseStart;
 const activity=input.activityDay??(today<start?start:today);
 if(input.readError||!day(today)||!day(start)||!day(courseEnd)||courseEnd<start||!day(activity)||(input.firstLessonDay!=null&&!day(input.firstLessonDay)))blocks.push('dati_non_verificabili');
 const validRules=Boolean(rules?.verified&&rules.issuerId.trim()&&Number.isInteger(rules.minimumAge)&&rules.minimumAge>=0&&rules.minimumAge<=100&&typeof rules.medicalRequired==='boolean'&&Array.isArray(rules.acceptedPatents));
 if(!validRules)blocks.push('regole_non_configurate');
 if(!['programmato','attivo'].includes(input.courseState))blocks.push('corso_non_operativo');
 if(input.membership!=='attiva')blocks.push('adesione');
 if(validRules&&rules){
  // Non basta una tessera di un altro ente, un pagamento o una emissione futura.
  if(!input.cards.some(c=>cardCoversDay(c,rules.issuerId,activity,today)))blocks.push('tesseramento');
  if(!day(input.birthDate)||input.birthDate>start)blocks.push('eta_non_verificata');
  else {
   const a=age(input.birthDate,start);
   if(a<rules.minimumAge)blocks.push('eta_minima');
   if(a<18&&!input.guardianAuthorizationVerified)blocks.push('tutore');
  }
  if(rules.medicalRequired&&!medicalCoversDay(input.medical,activity,today))blocks.push('certificato_medico');
  if(!patentCoversDay(input.patents,rules.acceptedPatents,activity,today))blocks.push('brevetto_propedeutico');
  if(day(courseEnd)&&input.cards.some(c=>cardCoversDay(c,rules.issuerId,activity,today))&&!input.cards.some(c=>cardCoversDay(c,rules.issuerId,courseEnd,today)))warnings.push('Tesseramento da rinnovare prima della fine del corso');
  if(rules.medicalRequired&&medicalCoversDay(input.medical,activity,today)&&!medicalCoversDay(input.medical,courseEnd,today))warnings.push('Certificato da rinnovare prima della fine del corso');
 }
 if(!input.privacyVerified)blocks.push('privacy');
 // Il giorno stesso non è automaticamente "prima dell'inizio": serve verifica esplicita.
 if(!input.activated&&today>=start&&!input.lateEntryApproved)blocks.push('ingresso_tardivo');
 const terminal=['ritirato','respinto','concluso'].includes(input.administrativeState);
 const status=terminal?'storica':blocks.length?(input.activated?'sospesa':'con_riserva'):'idonea';
 return {status,blocks,warnings,canActivate:!terminal&&input.administrativeState==='in_attesa'&&blocks.length===0,canAttend:!terminal&&input.administrativeState==='iscritto'&&Boolean(input.activated)&&blocks.length===0};
}
export function reservationReminderThreshold(days:number){
 if(!Number.isInteger(days)||days<0||days>30)return null;
 return days<=1?1:days<=7?7:30;
}
export function reservationReminderKey(enrollmentId:string,start:string,threshold:number){
 return enrollmentId+':riserva:'+start+':'+threshold;
}
