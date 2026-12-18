// Interpretazione difensiva del solo esito restituito dal database; nessun controllo client è autoritativo.
const labels:Record<string,string>={da_verificare:'Idoneità da verificare',con_riserva:'Iscritto con riserva · frequenza non abilitata',pronta:'Iscritto con riserva · requisiti soddisfatti',idonea:'Abilitato alla partecipazione',sospesa:'Sospesa · frequenza non abilitata',storica:'Storica'};
const reasons:Record<string,string>={dati_non_verificabili:'Dati non verificabili',regole_non_configurate:'Regole del corso da configurare',corso_non_operativo:'Corso non operativo',adesione:'Adesione da perfezionare',tesseramento:'Tesseramento valido alla data richiesta mancante',eta_non_verificata:'Data di nascita da verificare',eta_minima:'Età minima non raggiunta',certificato_medico:'Certificato medico da verificare o rinnovare',brevetto_propedeutico:'Brevetto propedeutico da verificare',privacy:'Accettazioni obbligatorie da verificare',tutore:'Autorizzazione del tutore da verificare',ingresso_tardivo:'Ingresso tardivo da autorizzare',requisiti_specifici:'Requisiti didattici specifici da verificare',incompatibilita_istruttore:'Incompatibilità istruttore da risolvere',verifica_finale:'Verifica didattica finale mancante'};
export function reservationState(value:unknown){
 const x=value&&typeof value==='object'?value as Record<string,unknown>:{};
 const state=typeof x.stato==='string'&&Object.hasOwn(labels,x.stato)?x.stato:'non_verificabile';
 const ordinary=x.modalita==='ordinaria';
 const label=ordinary&&state==='con_riserva'?'Richiesta in attesa · requisiti mancanti':ordinary&&state==='pronta'?'Richiesta in attesa · requisiti soddisfatti':labels[state]??'Idoneità non verificabile';
 return {state,label,tone:state==='idonea'?'success' as const:state==='storica'?'neutral' as const:state==='sospesa'?'danger' as const:'warning' as const,
  blocks:Array.isArray(x.blocchi)?x.blocchi.filter((k):k is string=>typeof k==='string').map(k=>Object.hasOwn(reasons,k)?reasons[k]:'Requisito da verificare'):[],
  blockDetails:Array.isArray(x.blocchi)?x.blocchi.filter((k):k is string=>typeof k==='string').map(code=>({code,label:Object.hasOwn(reasons,code)?reasons[code]:'Requisito da verificare'})):[],
  name:[x.cognome,x.nome].filter((k):k is string=>typeof k==='string'&&Boolean(k)).join(' ')};
}

/** Presentation only: these links neither change nor approve any requirement. */
export function reservationBlockAction(code:string,personId:string):{href?:string;label:string}{
 switch(code){
  case 'certificato_medico':return {href:'/area-personale/certificato?persona='+encodeURIComponent(personId),label:'Consulta o rinnova il certificato'};
  case 'adesione':case 'tesseramento':return {href:'/area-personale?tab=tessere',label:'Consulta adesione e tessere; se necessario contatta la segreteria'};
  case 'brevetto_propedeutico':return {href:'/area-personale/profilo',label:'Consulta o registra un brevetto esterno'};
  case 'eta_non_verificata':return {href:'/area-personale/profilo',label:'Verifica i dati anagrafici'};
  case 'dati_non_verificabili':return {href:'/area-personale/corsi?tab=iscrizioni',label:'Riprova'};
  default:return {label:'Contatta la segreteria per la verifica'};
 }
}
