/** Account-level application entry; never creates or approves a request and never infers membership from application approval. */
export function personalAdhesionEntry(state:string|null|undefined,ownActive:boolean){
 const status='/richiesta/stato',form='/richiesta/nuova';
 switch(state){
 case null:case undefined:
  return ownActive?{title:'Adesione attiva',description:'Consulta lo stato associativo e i tesseramenti della stagione.',label:'Adesioni e tessere',href:'?tab=tessere'}:{title:'Presenta la tua domanda',description:'Non risulta una domanda associata a questo account. Se sei già socio, verifica prima con la segreteria.',label:'Richiedi adesione',href:form};
 case 'bozza':return {title:'Domanda in bozza',description:'Riprendi la compilazione senza creare una nuova pratica.',label:'Continua la domanda',href:form};
 case 'integrazione_richiesta':return {title:'Integrazioni richieste',description:'Completa le informazioni richieste dalla segreteria.',label:'Completa la domanda',href:form};
 case 'inviata':case 'in_verifica':return {title:'Domanda in verifica',description:'La segreteria sta esaminando la tua pratica.',label:'Vedi stato domanda',href:status};
 case 'approvata':return {title:'Domanda approvata',description:'L’approvazione è distinta da adesione stagionale, quota e tesseramento.',label:'Vedi la domanda',href:status};
 case 'respinta':return {title:'Esito della domanda',description:'Consulta il messaggio della segreteria.',label:'Vedi esito domanda',href:status};
 default:return {title:'Stato da verificare',description:'Consulta la pratica esistente senza avviarne un’altra.',label:'Consulta la domanda',href:status};
 }
}
