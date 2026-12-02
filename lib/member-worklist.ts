// SEMPL-004 presentation only: no additional reads, permissions or eligibility rules.
export type ReadState<T>={ok:true;value:T}|{ok:false};
type Balance={id:string;stagione_id:string;residuo:number|string};
type Tone='success'|'warning'|'danger'|'neutral';
type Action={label:string;href:string};
type Item={key:string;label:string;state:string;tone:Tone;action?:Action;note?:string};
type Input={person:string;season:ReadState<{id:string;name:string}|null>;membership:ReadState<{id:string;state:string}|null>;card:ReadState<{id:string;state:string}|null>;certificate:ReadState<{state:string;hasDocument:boolean}|null>;quotes:ReadState<Balance[]>;courseBalances:ReadState<Balance[]>;guidedLabel?:string};
export function memberWorklist(input:Input):Item[]{
 const {person,season,membership,card,certificate,quotes,courseBalances}=input;
 const member='/gestionale/soci/'+encodeURIComponent(person),module=(key:string,extra:Record<string,string>={})=>'/gestionale/moduli/'+key+'?'+new URLSearchParams({persona:person,...extra}).toString();
 const tab=(key:string)=>member+'?tab='+key;
 const unknown=(key:string,label:string,href:string):Item=>({key,label,state:'Non verificabile',tone:'neutral',action:{label:'Verifica dati',href}});
 const items:Item[]=[];
 const current=season.ok?season.value:null,adhesion=membership.ok?membership.value:null;
 if(!season.ok||!membership.ok)items.push(unknown('membership','Adesione',tab('adesioni')));
 else if(!current)items.push({key:'membership',label:'Adesione',state:'Nessuna stagione attiva',tone:'warning',action:{label:'Verifica stagione',href:tab('adesioni')}});
 else {
  const labels:Record<string,string>={attiva:'Attiva',da_perfezionare:'Da perfezionare',sospesa:'Sospesa',cessata:'Cessata'};
  const state=adhesion?.state??'assente';
  items.push({key:'membership',label:'Adesione',state:state==='assente'?'Non registrata':labels[state]??'Non verificabile',tone:state==='attiva'?'success':state==='cessata'?'danger':labels[state]||state==='assente'?'warning':'neutral',action:state==='attiva'?undefined:{label:input.guidedLabel??'Verifica adesione',href:tab('adesioni')}});
 }
 const cardLabels:Record<string,string>={valida:'Valida',in_scadenza:'In scadenza',scaduta:'Scaduta',sospesa:'Sospesa',da_emettere:'Da emettere',non_ancora_valida:'Non ancora valida',non_verificabile:'Non verificabile'};
 if(!season.ok||!membership.ok||!card.ok)items.push(unknown('card','Tessera più recente della stagione',tab('tesseramenti')));
 else if(!current||!adhesion)items.push({key:'card',label:'Tessera più recente della stagione',state:'Stagione o adesione da verificare',tone:'neutral',action:{label:'Verifica adesione',href:tab('adesioni')}});
 else {
  const c=card.value,valid=c?.state==='valida',eligible=['attiva','da_perfezionare'].includes(adhesion.state);
  items.push({key:'card',label:'Tessera più recente della stagione',state:c?cardLabels[c.state]??'Non verificabile':'Non registrata',tone:valid?'success':c?.state==='scaduta'||c?.state==='sospesa'?'danger':c&&!cardLabels[c.state]||c?.state==='non_verificabile'?'neutral':'warning',note:'Indicatore della tessera con scadenza più recente, non certificazione dei requisiti di un corso.',action:valid?undefined:eligible?{label:c?'Gestisci tessera':'Registra tesseramento',href:c?module('tesseramenti',{edit:c.id}):module('tesseramenti',{nuovo:'1',adesione:adhesion.id})}:{label:'Verifica storico tesseramenti',href:tab('tesseramenti')}});
 }
 function financial(key:string,label:string,read:ReadState<Balance[]>,kind:'quota'|'corso'):Item{
  if(!season.ok||!read.ok)return unknown(key,label,tab('pagamenti'));
  if(!current)return {key,label,state:'Stagione non disponibile',tone:'neutral',action:{label:'Verifica storico',href:tab('pagamenti')}};
  const rows=read.value.filter(r=>r.stagione_id===current.id);
  if(!rows.length)return {key,label,state:'Nessun debito registrato',tone:'neutral',note:'Non equivale a quota pagata.',action:{label:'Verifica posizione',href:tab('pagamenti')}};
  if(rows.some(r=>r.residuo==null||r.residuo===''||!Number.isFinite(Number(r.residuo))||Number(r.residuo)<0))return unknown(key,label,tab('pagamenti'));
  const residual=rows.reduce((s,r)=>s+Number(r.residuo),0);
  return {key,label,state:residual>0?new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'}).format(residual)+' residui':'Nessun residuo sulle voci registrate',tone:residual>0?'warning':'success',action:residual>0?{label:kind==='quota'?'Incassa quota associativa':'Incassa quote corsi',href:'/gestionale/incassi?'+new URLSearchParams({persona:person,stagione:current.id,tab:kind,stato:'residuo'}).toString()}:undefined};
 }
 items.push(financial('quota','Quota associativa · stagione',quotes,'quota'),financial('course-payment','Quote corsi · stagione',courseBalances,'corso'));
 if(!certificate.ok)items.push(unknown('certificate','Ultimo certificato registrato',tab('certificati')));
 else {
  const cert=certificate.value;
  const labels:Record<string,string>={valido:'Valido',in_scadenza:'In scadenza',scaduto:'Scaduto',non_valido:'Non valido',in_attesa:'In attesa di verifica',mancante:'Documento mancante'};
  const state=!cert?'Nessun certificato registrato':labels[cert.state]??'Non verificabile';
  items.push({key:'certificate',label:'Ultimo certificato registrato',state,tone:cert?.state==='valido'?'success':cert?.state==='scaduto'||cert?.state==='non_valido'?'danger':cert&&!labels[cert.state]?'neutral':'warning',note:'Indicatore amministrativo; la verifica di idoneità resta specifica per corso.',action:cert?.state==='valido'?undefined:{label:!cert||!cert.hasDocument?'Carica certificato':'Verifica certificato',href:!cert||!cert.hasDocument?'/area-personale/certificato?'+new URLSearchParams({persona:person}).toString():tab('certificati')}});
 }
 return items;
}
