'use server';
import {memberTabForModule} from '@/lib/secretariat';
import {courseDuplicate,removeCourseEdition} from '@/lib/course-errors';
import {todayRome} from '@/lib/area-soci';
import {paymentAmount,validPaymentDate} from '@/lib/payment-tools';
import {redirect} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {requireStaff} from '@/lib/security';
import {modules,isModuleKey,type Field,type Module} from '@/lib/modules';
import {formatRome,parseAttendanceSnapshot} from '@/lib/course-tools';
import {italianLocalToISO} from '@/lib/format';
import {identityFromForm,validaSalvataggioAnagrafica} from '@/lib/verifica-anagrafica';
import {adhesionSnapshotColumns,validateAdhesionEdit,createdMemberHref,type AdhesionSnapshot} from '@/lib/adhesion-edit';
import {guidedAdhesionAction} from '@/app/gestionale/soci/adesioni-actions';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const text=(f:FormData,k:string)=>String(f.get(k)??'').trim();
const errorPath=(key:string,code:string)=>`/gestionale/moduli/${encodeURIComponent(key)}?msg=${code}`;
export async function saveModuleRecord(form:FormData) {
 const key=text(form,'modulo');
 if(!isModuleKey(key)) redirect('/gestionale?msg=permessi');
 if(key==='pagamenti') redirect('/gestionale/incassi');
 const module:Module=modules[key];
 const {supabase,user}=await requireStaff();
 if(module.adminOnly){
  const {data}=await supabase.from('ruoli_utente').select('ruolo').eq('utente_id',user.id).eq('ruolo','amministratore').maybeSingle();
  if(!data) redirect('/gestionale?msg=permessi');
 }
 const id=text(form,'id');
 const creatingPerson=key==='anagrafiche'&&!id;
 const personRequest=creatingPerson?text(form,'richiesta_id'):'';
 const personDestination=creatingPerson?text(form,'destinazione_anagrafica'):'';
 if(creatingPerson&&(!uuid.test(personRequest)||!['anagrafica','adesioni'].includes(personDestination)))return {error:'Riapri il modulo e scegli come proseguire dopo il salvataggio.'};
 if(id && (!uuid.test(id)||module.appendOnly)) redirect(errorPath(key,'permessi'));
 if(key==='anagrafiche'&&id)return {error:'Usa l’editor della scheda persona, che verifica anche le modifiche concorrenti.',href:'/gestionale/soci/'+id+'?tab=anagrafica&modifica=1'};
 // Le modifiche a lezioni esistenti passano dall'editor atomico di orario e corsie.
 if(key==='calendario'&&id)redirect(`/gestionale/calendario-visivo/${id}`);
 if(key==='calendario'&&!id)return {error:'Usa il modulo guidato Nuova lezione dal calendario.',href:'/gestionale/calendario-visivo?nuovo=1'};
 if(key==='anagrafiche'){
  const {compilaProvincia}=await import('@/lib/province-comuni');
  await compilaProvincia(form,'nascita');await compilaProvincia(form,'residenza');
 }
 const changes:Record<string,unknown>={};
 for(const field of module.fields) {
  const raw=text(form,field.name);
  if(!id&&!raw&&((key==='edizioni'&&field.name==='direttore_id')))return {field:field.name,error:'Seleziona '+field.label.toLowerCase()+'.'};
  if(field.type==='checkbox') {changes[field.name]=form.get(field.name)==='on';continue;}
  if(field.required&&!raw) return {error:'Controlla il campo '+field.label+'.',field:field.name};
  if(!raw){changes[field.name]=null;continue;}
  if(raw.length>8000) return {error:'Controlla il campo '+field.label+'.',field:field.name};
  if(field.options&&!field.options.includes(raw)) return {error:'Controlla il campo '+field.label+'.',field:field.name};
  if(field.type==='reference'&&!uuid.test(raw)) return {error:'Controlla il campo '+field.label+'.',field:field.name};
  if(field.type==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) return {error:'Controlla il campo '+field.label+'.',field:field.name};
  if(field.type==='days'){
   const values=raw.split(',').map(x=>x.trim());
   if(values.length<1||values.length>10||values.some(x=>!/^\d{1,3}$/.test(x)))return {error:'Controlla il campo '+field.label+'.',field:field.name};
   const days=[...new Set(values.map(Number))];
   if(days.some(x=>x>365))return {error:'Controlla il campo '+field.label+'.',field:field.name};
   changes[field.name]=days.sort((a,b)=>b-a);continue;
  }
  if(field.type==='number'){
   const num=Number(raw.replace(',','.'));
   if(!Number.isFinite(num)||(field.min!==undefined&&num<field.min)||(field.step==='1'&&!Number.isInteger(num)))
    return {error:'Controlla il campo '+field.label+'.',field:field.name};
   changes[field.name]=num;continue;
  }
  if(field.type==='date'&&!validPaymentDate(raw))return {error:'Controlla il campo '+field.label+'.',field:field.name};
  if(field.type==='datetime'){
   try{changes[field.name]=italianLocalToISO(raw);}catch{return {error:'Controlla il campo '+field.label+'.',field:field.name};}
   continue;
  }
  changes[field.name]=raw;
 }
 if(key==='edizioni'&&changes.stato==='annullato')return {field:'stato',error:'Usa il pulsante Annulla corso nella configurazione dell’edizione.',href:id?'/gestionale/corsi/'+id+'?tab=configurazione':undefined};
 if(key==='brevetti'){
  if(!id&&!['interno','esterno'].includes(String(changes.origine??'')))return {error:'Seleziona l’origine del brevetto.',field:'origine'};
  if(!id&&changes.origine==='interno'&&!changes.edizione_id)return {error:'Seleziona l’edizione interna frequentata.',field:'edizione_id'};
  if(changes.origine==='esterno'){
   if(changes.edizione_id)return {error:'Un brevetto esterno non è collegato a un corso interno.',field:'edizione_id'};
   if(!changes.ente)return {error:'Indica la didattica esterna.',field:'ente'};
   if(!changes.stato_verifica)changes.stato_verifica='in_attesa';
  }else if(!id){changes.stato_verifica='verificato';changes.centro_rilascio=null;changes.istruttore_esterno=null;}
  else if(!changes.stato_verifica)changes.stato_verifica='verificato';
 }
 let equipmentBefore:{stato:string;ultima_revisione:string|null;prossima_revisione:string|null}|null=null;
 if(key==='attrezzature'){
  if(id){
   const before=await supabase.from('attrezzature').select('stato,ultima_revisione,prossima_revisione').eq('id',id).maybeSingle();
   if(before.error||!before.data)return {error:'Attrezzatura non disponibile.'};equipmentBefore=before.data;
   const {count,error}=await supabase.from('assegnazioni_attrezzature').select('id',{count:'exact',head:true}).eq('attrezzatura_id',id).is('restituita_il',null);
   if(error||count===null)return {error:'Prestiti non verificabili.'};
   if(count>0&&changes.stato==='disponibile'||count===0&&changes.stato==='assegnata')return {field:'stato',error:'Lo stato deve essere coerente con i prestiti aperti.'};
   const {count:reviews,error:reviewError}=await supabase.from('revisioni_attrezzature').select('id',{count:'exact',head:true}).eq('attrezzatura_id',id);
   if(reviewError||reviews===null)return {error:'Revisioni non verificabili.'};
   if(reviews>0){if(equipmentBefore.ultima_revisione!==changes.ultima_revisione||equipmentBefore.prossima_revisione!==changes.prossima_revisione)return {error:'Le date di revisione sono cambiate o dipendono dallo storico. Riapri la scheda.'};delete changes.ultima_revisione;delete changes.prossima_revisione;}
  }else if(changes.stato==='assegnata')return {error:'Registra una consegna per assegnare l’attrezzatura.'};
 }
 if(key==='revisioni'){
  const date=String(changes.data_intervento??''),next=String(changes.prossimo_intervento??'');
  if(!validPaymentDate(date)||date>todayRome()||next&&(!validPaymentDate(next)||next<date))return {field:'data_intervento',error:'Controlla data intervento e prossima revisione.'};
  if(id){
   if(!validPaymentDate(text(form,'data_attesa')))return {error:'Riapri la revisione prima di modificarla.'};
  }else{
   const request=text(form,'richiesta_id');
   if(!uuid.test(request))return {error:'Riapri il modulo per registrare la revisione.'};
   const {error}=await supabase.rpc('registra_revisione',{
    p_richiesta:request,p_attrezzatura:changes.attrezzatura_id,p_data:date,p_prossimo:changes.prossimo_intervento,
    p_tipo:changes.tipo,p_esito:changes.esito,p_costo:changes.costo,p_note:changes.note,
    p_distinta:form.get('conferma_simile')==='on',
   });
   if(error?.code==='P3503')return {field:'conferma_simile',error:'Esiste un intervento simile. Controlla lo storico e conferma solo se è distinto.'};
   if(error?.code==='P3502')return {error:'Questa richiesta risulta già registrata con dati diversi. Controlla lo storico prima di riprovare.'};
   if(error)return {error:'Revisione non confermata. Verifica i dati e riprova.'};
   revalidatePath('/gestionale','layout');
   redirect(errorPath(key,'salvato'));
  }
 }
 if(key==='tesseramenti'&&changes.stato==='attiva'&&(!changes.emessa_il||String(changes.emessa_il)>todayRome()))return {field:'emessa_il',error:'Indica la data effettiva di emissione, non futura.'};
 if(key==='iscrizioni'&&id&&!['in_attesa','iscritto','ritirato','concluso','respinto'].includes(text(form,'stato_atteso')))return {error:'Riapri l’iscrizione prima di modificare lo stato.'};
 if(key==='consegne'){
  if(id)return {error:'Usa il pulsante Registra restituzione. I dati storici del prestito non sono riscrivibili da questo modulo.'};
  if(!changes.persona_id&&!changes.edizione_id)return {error:'Seleziona almeno una persona o un corso.'};
  if(changes.restituita_il||!validPaymentDate(String(changes.assegnata_il))||String(changes.assegnata_il)>todayRome())return {error:'Controlla la data della consegna. Registra la restituzione separatamente.'};
  if(changes.edizione_id){const {data:edition,error:editionError}=await supabase.from('edizioni_corsi').select('stato').eq('id',String(changes.edizione_id)).maybeSingle();if(editionError||!edition)return {field:'edizione_id',error:'Corso non verificabile.'};if(edition.stato==='annullato')return {field:'edizione_id',error:'Non puoi registrare una nuova consegna per un corso annullato. Registra le restituzioni effettive nello storico.'};}
  const {data:item,error}=await supabase.from('attrezzature').select('stato').eq('id',String(changes.attrezzatura_id)).maybeSingle();
  if(error||!item||item.stato!=='disponibile')return {field:'attrezzatura_id',error:'Attrezzatura non disponibile per la consegna.'};
 }
 if(key==='contabilita'){
  const amount=paymentAmount(text(form,'importo'));
  if(amount===null||!validPaymentDate(text(form,'data_movimento')))return {error:'Controlla importo in centesimi e data.',field:'importo'};
  changes.importo=amount;
 }
 if(key==='anagrafiche') {
  for(const fld of ['provincia_nascita','provincia_residenza']) {
   const val=String(changes[fld]??'').toUpperCase();
   if(val&&!/^[A-Z]{2}$/.test(val))return {error:"Controlla i campi obbligatori e i formati."};
   changes[fld]=val||null;
  }
  for(const fld of ['stato_nascita','stato_residenza']){
   const val=String(changes[fld]??'');
   if(val.length>(fld==='stato_nascita'?100:15))return {error:"Controlla i campi obbligatori e i formati."};
   changes[fld]=val?val[0].toUpperCase()+val.slice(1).toLowerCase():null;
  }
  let previous:import('@/lib/verifica-anagrafica').Identity & {codice_catastale_nascita?:unknown;cf_omocodia_verificata?:unknown;cf_override_motivo?:unknown}|null=null;
  if(id){
   const {data,error}=await supabase.from('persone').select('nome,cognome,data_nascita,luogo_nascita,provincia_nascita,stato_nascita,sesso_cf,codice_fiscale,codice_catastale_nascita,cf_omocodia_verificata,cf_override_motivo').eq('id',id).single();
   if(error||!data)return {error:"Operazione non completata. Controlla i dati e riprova."};
   previous=data;
  }
  const check=await validaSalvataggioAnagrafica(identityFromForm(form),previous,form.get('cf_omocodia_verificata')==='on',text(form,'cf_override_motivo'));
  if(check.error)return {error:'Controlla il codice fiscale e i dati anagrafici.',field:'codice_fiscale'};
  changes.codice_catastale_nascita=check.code;
  changes.cf_omocodia_verificata=check.omocodia;
  changes.cf_override_motivo=check.reason;
  changes.codice_fiscale=String(changes.codice_fiscale??'').trim().toUpperCase()||null;
  if(!id&&!changes.codice_fiscale&&!changes.data_nascita)return {field:'data_nascita',error:'Per una nuova anagrafica senza codice fiscale inserisci almeno la data di nascita e verifica il documento di identità.'};
  // Staff-only preflight: the unique database index remains authoritative
  // if another request writes between this lookup and the save.
  if(changes.codice_fiscale){
   let matching=supabase.from('persone').select('id').ilike('codice_fiscale',String(changes.codice_fiscale).replace(/[\\%_]/g,'\\$&'));
   if(id)matching=matching.neq('id',id);
   const {data:matches,error:lookupError}=await matching.limit(2);
   if(lookupError)return {error:'Impossibile verificare l’unicità dell’anagrafica. Riprova prima di salvare.'};
   if(matches?.length)return {field:'codice_fiscale',error:'Esiste già un’anagrafica con questo codice fiscale. Usa la scheda esistente: non creare una seconda persona.',href:matches.length===1?'/gestionale/soci/'+matches[0].id:'/gestionale/moduli/anagrafiche'};
  }
 }
 if(key==='iscrizioni'&&!id&&changes.stato!=='iscritto')return {error:"Il socio non soddisfa i requisiti di iscrizione."};
 if(key==='istruttori'){
  const person=String(changes.persona_id??'');
  const {data:qualified}=await supabase.from('qualifiche_istruttori').select('id').eq('persona_id',person).limit(1);
  if(!qualified?.length)return {error:"Operazione non consentita: controlla duplicati, date e collegamenti."};
 }
 let expectedAdhesion:AdhesionSnapshot|null=null;
 if(key==='adesioni'){
  // SEMPL-008: identity and the existing minutes link are immutable in this ordinary editor.
  const previous=id?await supabase.from('adesioni').select(adhesionSnapshotColumns).eq('id',id).maybeSingle():null;
  if(id){
   if(previous?.error||!previous?.data)return {error:'Adesione non disponibile. Riapri la scheda.'};
   const checked=validateAdhesionEdit(id,form.get('adesione_attesa'),previous.data,changes);
   if(!checked.ok)return {error:checked.error,field:checked.field};
   expectedAdhesion=checked.expected;
   const context=text(form,'return_persona');
   if(context&&context!==expectedAdhesion.persona_id)return {error:'L’adesione non appartiene alla scheda selezionata. Riapri la scheda corretta.'};
   changes.verbale_cda_id=checked.verbale;
  }
  if(changes.stato==='attiva'&&previous?.data?.stato!=='attiva'){
   if(!id||!expectedAdhesion)return {error:'Registra prima l’adesione da perfezionare; attivala separatamente dopo la verifica delle condizioni associative.'};
   if(!['da_perfezionare','sospesa'].includes(expectedAdhesion.stato))return {error:'La nuova ammissione dopo cessazione richiede la verifica della procedura associativa.'};
   if(changes.verbale_cda_id!==expectedAdhesion.verbale_cda_id||changes.note!==(expectedAdhesion.note?.trim()||null))return {error:'Salva prima eventuali modifiche a note e verbale senza cambiare lo stato; poi conferma l’attivazione.'};
   const guided=new FormData();guided.set('tipo_adesione',expectedAdhesion.stato==='sospesa'?'riattiva':'attiva');guided.set('persona_id',expectedAdhesion.persona_id);guided.set('stagione_id',expectedAdhesion.stagione_id);guided.set('adesione_id',id);guided.set('revisione_sempl',String(expectedAdhesion.revisione_sempl));guided.set('richiesta_id',text(form,'richiesta_id'));guided.set('conferma_adesione',text(form,'conferma_adesione'));
   return guidedAdhesionAction(guided);
  }
  if(changes.verbale_cda_id&&changes.verbale_cda_id!==previous?.data?.verbale_cda_id){
   const {data:verbale,error:verbaleError}=await supabase.from('cda_verbali').select('id').eq('id',String(changes.verbale_cda_id)).eq('stato','approvato').in('tipo',['Approvazione Adesioni Soci','Misto']).maybeSingle();
   if(verbaleError||!verbale)return {field:'verbale_cda_id',error:'La delibera selezionata non è disponibile o non è approvata per l’ammissione soci.',href:'/organi-sociali'};
  }
 }
 if(key==='addebiti'&&id){
  // Non riassegnare un debito a un altro socio/corso (anche con pagamenti esistenti).
  const {data:existing,error}=await supabase.from('addebiti_corsi').select('iscrizione_id').eq('id',id).single();
  if(error||!existing||existing.iscrizione_id!==changes.iscrizione_id)return {error:"La quota non può essere riassegnata a un'altra iscrizione."};
 }
 if(key==='addebiti'&&!id){
  const {data:eligible,error}=await supabase.from('iscrizioni_corsi').select('id,stato,riserva_autorizzata_il,edizione:edizioni_corsi!inner(stato,stagione:stagioni!inner(attiva))').eq('id',String(changes.iscrizione_id)).in('edizione.stato',['programmato','attivo']).eq('edizione.stagione.attiva',true).maybeSingle();
  const edition=eligible?.edizione as unknown as {stato:string}|undefined;
  if(error||!eligible||!(eligible.stato==='iscritto'&&edition?.stato==='attivo'||eligible.stato==='in_attesa'&&eligible.riserva_autorizzata_il&&['programmato','attivo'].includes(edition?.stato??'')))return {error:"Seleziona un’iscrizione confermata o una riserva autorizzata nella stagione attiva."};
 }
 if(key==='comunicazioni'&&!id) changes.autore_id=user.id;
 if(key==='corsie'&&id){
  const {data:previous,error:readError}=await supabase.from('corsie').select('piscina_id').eq('id',id).maybeSingle();
  if(readError||!previous)return {error:'Corsia non disponibile.'};
  if(previous.piscina_id!==changes.piscina_id)return {field:'piscina_id',error:'La corsia resta associata all’impianto originale per tutelare le relazioni storiche. Configura una nuova corsia nell’altra piscina.'};
 }
 if(key==='prenotazioni'){
  const start=Date.parse(String(changes.inizio)),end=Date.parse(String(changes.fine));
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return {field:'fine',error:'La fine deve essere successiva all’inizio.'};
  if(id){
   const {data:previous,error}=await supabase.from('prenotazioni_corsie').select('lezione_id,corsia_id,inizio,fine,stato').eq('id',id).maybeSingle();
   if(error||!previous)return {error:'Prenotazione non disponibile.'};
   if(previous.lezione_id!==changes.lezione_id||previous.corsia_id!==changes.corsia_id)return {error:'La prenotazione resta collegata alla lezione e alla corsia originali. Annullala e crea una nuova prenotazione se necessario.'};
  }
  const [lesson,lane]=await Promise.all([supabase.from('lezioni').select('piscina_id,inizio,fine,annullata_il').eq('id',String(changes.lezione_id)).maybeSingle(),supabase.from('corsie').select('piscina_id').eq('id',String(changes.corsia_id)).maybeSingle()]);
  if(lesson.error||lane.error||!lesson.data||!lane.data)return {error:'Lezione o corsia non disponibili.'};
  if(lesson.data.piscina_id!==lane.data.piscina_id||start<Date.parse(lesson.data.inizio)||end>Date.parse(lesson.data.fine))return {field:'corsia_id',error:'La corsia deve appartenere alla piscina della lezione e la prenotazione deve rientrare nel suo orario.'};
  if(changes.stato==='confermata'&&lesson.data.annullata_il)return {error:'Non puoi prenotare una lezione annullata.'};
 }
 let query;
 if(key==='tesseramenti'&&!id){
  const requestId=text(form,'richiesta_tessera');
  if(!uuid.test(requestId))return {error:'Riapri il modulo prima di registrare la tessera.'};
  const {data:issuers,error:issuerError}=await supabase.from('enti_tesseramento_p321').select('id,nome').eq('attivo',true);
  const normalize=(s:string)=>s.trim().replace(/\s+/g,' ').toLocaleLowerCase('it');
  const issuer=issuers?.find(x=>normalize(x.nome)===normalize(String(changes.ente??'')));
  if(issuerError||!issuer)return {field:'ente',error:'Seleziona un ente configurato dall’amministratore.'};
  query=supabase.rpc('registra_tesseramenti_p321',{p_ente:issuer.id,p_righe:[{richiesta_id:requestId,adesione_id:changes.adesione_id,numero:changes.numero_tessera,emessa:changes.emessa_il,scade:changes.scade_il,stato:changes.stato,note:changes.note}]});
 }else if(key==='tesseramenti'&&id){
  const revision=text(form,'revisione_attesa');
  if(!/^[1-9][0-9]{0,14}$/.test(revision))return {error:'Riapri la tessera prima di salvarla.'};
  query=supabase.rpc('aggiorna_tesseramento_p321',{p_id:id,p_revisione:Number(revision),p_adesione:changes.adesione_id,p_ente:changes.ente,p_numero:changes.numero_tessera,p_emessa:changes.emessa_il,p_scade:changes.scade_il,p_stato:changes.stato,p_note:changes.note});
 }else if(key==='iscrizioni'&&!id){
  const motivo=form.get('deroga_istruttore')==='on'?text(form,'deroga_motivo').trim():null;
  if(motivo!==null&&(motivo.length<5||motivo.length>500))return {field:'deroga_motivo',error:'Indica una motivazione di 5–500 caratteri.'};
  if(form.get('requisiti_specifici_verificati')!=='on')return {error:'Conferma la verifica dei requisiti specifici o usa la riserva dalla scheda corso.'};
  query=supabase.rpc('iscrivi_ordinaria_verificata',{p_edizione:changes.edizione_id,p_persona:changes.persona_id,p_motivo:motivo,p_note:changes.note,p_requisiti_specifici:true,p_tutore:form.get('tutore_verificato')==='on'});
 }else if(id){
  const writeChanges=key==='adesioni'?Object.fromEntries(Object.entries(changes).filter(([field])=>!['persona_id','stagione_id'].includes(field))):changes;
  let update=supabase.from(module.table).update(writeChanges).eq('id',id);
  if(key==='adesioni'){
   if(!expectedAdhesion)return {error:'Riapri l’adesione prima di salvarla.'};
   update=update.eq('persona_id',expectedAdhesion.persona_id).eq('stagione_id',expectedAdhesion.stagione_id).eq('revisione_sempl',expectedAdhesion.revisione_sempl);
  }
  if(key==='revisioni'){
   const expectedNext=text(form,'prossima_attesa');
   update=update.eq('attrezzatura_id',String(changes.attrezzatura_id)).eq('data_intervento',text(form,'data_attesa'));
   update=expectedNext?update.eq('prossimo_intervento',expectedNext):update.is('prossimo_intervento',null);
  }
  if(key==='contabilita')update=update.is('pagamento_id',null);
  if(key==='iscrizioni'){
   if(changes.stato==='iscritto'&&text(form,'stato_atteso')==='in_attesa')return {error:'Conferma dalla scheda del corso per verificare tutti i requisiti, oppure autorizza una riserva.',href:'/gestionale/corsi/'+changes.edizione_id+'?tab=allievi'};
   update=update.eq('stato',text(form,'stato_atteso'));
  }
  if(key==='presenze'){
   const raw=form.get('presenza_attesa'),expected=parseAttendanceSnapshot(raw);
   if(!expected||expected.id!==id)return {error:'Riapri la presenza prima di modificarla.'};
   const identity=JSON.parse(String(raw));
   if(!uuid.test(String(identity.lezione_id))||!uuid.test(String(identity.persona_id))||changes.lezione_id!==identity.lezione_id||changes.persona_id!==identity.persona_id)return {error:'Non puoi riassegnare una presenza esistente.'};
   update=update.eq('lezione_id',identity.lezione_id).eq('persona_id',identity.persona_id);
   update=expected.presente===null?update.is('presente',null):update.eq('presente',expected.presente);
   update=expected.nota_didattica===null?update.is('nota_didattica',null):update.eq('nota_didattica',expected.nota_didattica);
  }
  if(key==='presenze'){
   const raw=form.get('presenza_attesa'),expected=parseAttendanceSnapshot(raw);
   if(!expected||expected.id!==id)return {error:'Riapri la presenza prima di modificarla.'};
   const identity=JSON.parse(String(raw));
   if(!uuid.test(String(identity.lezione_id))||!uuid.test(String(identity.persona_id)))return {error:'Riapri la presenza prima di modificarla.'};
   update=update.eq('lezione_id',identity.lezione_id).eq('persona_id',identity.persona_id);
   update=expected.presente===null?update.is('presente',null):update.eq('presente',expected.presente);
   update=expected.nota_didattica===null?update.is('nota_didattica',null):update.eq('nota_didattica',expected.nota_didattica);
  }
  if(key==='attrezzature'&&equipmentBefore){update=update.eq('stato',equipmentBefore.stato);for(const field of ['ultima_revisione','prossima_revisione'] as const){const value=equipmentBefore[field];update=value?update.eq(field,value):update.is(field,null);}}
  if(key==='certificati'){
   const expected=text(form,'documento_atteso');
   if(!expected&&changes.esito_verifica==='valido')return {error:'Carica il certificato prima di validarlo.',field:'esito_verifica'};
   update=expected?update.eq('documento_id',expected):update.is('documento_id',null);
  }
  query=update.select('id').single();
 }
 else query=supabase.from(module.table).insert(creatingPerson?{...changes,id:personRequest}:changes).select('id').single();
 const {data:savedRecord,error}=await query;
 if(error) {
  if(key==='adesioni'&&['PGRST116','40001','40P01','55P03'].includes(error.code??''))return {error:'Adesione modificata o operazione concorrente. Riapri la scheda prima di riprovare.'};
  if(key==='adesioni'&&['P3702','P3901'].includes(error.code??''))return {error:'L’identità dell’adesione è protetta dai dati collegati.'};
  if(key==='tesseramenti'&&['40P01','40001'].includes(error.code??''))return {error:'Operazioni simultanee: nessuna modifica confermata. Riapri la tessera e riprova.'};
  if(key==='tesseramenti'&&error.code==='P3701')return {error:'La tessera è stata modificata da un altro operatore. Riaprila prima di riprovare.'};
  if(key==='tesseramenti'&&error.code==='P3702')return {error:'Non puoi riassegnare una tessera a un altro socio o ente.'};
  if(key==='tesseramenti'&&error.code==='23505')return {error:'Tesseramento o numero già registrato secondo le regole dell’ente.'};
  if(key==='tesseramenti'&&error.code==='P3703')return {error:'Verifica ente, adesione, numero e periodo di validità.'};
  if(key==='tesseramenti'&&error.code==='P3704')return {error:'Questa richiesta è già stata utilizzata. Riapri il modulo.'};
  if(key==='adesioni'&&error.code==='P0001'&&error.message.includes('Attivazione senza delibera'))return {error:'La nuova procedura di attivazione non è ancora disponibile. Contatta l’amministratore.'};
  if(key==='adesioni'&&error.code==='P0001'&&error.message.includes('Delibera non valida'))return {field:'verbale_cda_id',error:'La delibera facoltativa selezionata non è approvata per l’ammissione soci.'};
  if(key==='adesioni'&&error.code==='23505')return {field:'stagione_id',error:'Esiste già un’adesione per questa persona e stagione.'};
  if(key==='revisioni'&&error.code==='P3504')return {field:'data_intervento',error:'La correzione cambierebbe una scadenza di origine incerta. Verifica le date nello storico.'};
  if(key==='presenze'&&error.code==='P3852')return {error:'Allievo non abilitato alla frequenza per la data della lezione.'};
  if(key==='presenze'&&['PGRST116','23505','40001','40P01'].includes(error.code??''))return {error:'La presenza è cambiata o risulta già registrata. Riapri la scheda prima di riprovare.'};
  if(key==='iscrizioni'&&error.code==='PGRST116')return {error:'Iscrizione modificata da un altro operatore. Riapri la scheda.'};
  if(key==='revisioni'&&error.code==='PGRST116')return {error:'La revisione è cambiata. Riapri la scheda prima di riprovare.'};
  if(key==='edizioni'||key==='corsi'){const dup=await courseDuplicate(supabase,module.table,changes,error);if(dup)return dup;}
  if(key==='edizioni'&&error.code==='P3512')return {field:'direttore_id',error:'Scegli un istruttore con qualifica registrata e non già assegnato come aiuto nello stesso corso.'};
  if(key==='edizioni'&&error.code==='P3511')return {field:'direttore_id',error:'L’incarico di un corso concluso o annullato non è modificabile.'};
  if(error.code==='P3510')return {error:'Incarico non coerente. Modifica l’istruttore responsabile dalla configurazione del corso.',field:key==='edizioni'?'direttore_id':'persona_id'};
  if(error.code==='P3520')return {field:'persona_id',error:'La stessa persona non può essere allievo e istruttore nella stessa edizione.'};
  if(error.code==='P3521')return {field:'persona_id',error:'Per iscrivere un istruttore occorre una deroga. Per iscrizioni già esistenti, apri la scheda del corso.'};
  if(error.code==='P3421')return {error:'L’istruttore responsabile non può essere allievo della stessa edizione.',field:key==='edizioni'?'direttore_id':'persona_id'};
  if(error.code==='P3422')return {error:'Controlla l’origine del brevetto e, per i brevetti interni, l’edizione frequentata con istruttore responsabile assegnato.',field:'edizione_id'};
  if(error.code==='P3803')return {field:'edizione_id',error:'Il corso è stato annullato. Nessuna consegna registrata.'};
  if(error.code==='P3802')return {error:'Una lezione non terminata ha presenze registrate. Nessuna modifica effettuata: verifica prima il registro.'};
  if(key==='attrezzature')return {error:'Salvataggio non riuscito: verifica codice univoco e possibili modifiche concorrenti.'};
  if(key==='certificati')return {error:'Verifica documento, stato e date del certificato.',field:'esito_verifica'};
  // 23P01: violazione del vincolo PostgreSQL EXCLUDE sull'occupazione corsie.
  // Mostrare un'indicazione comprensibile senza esporre dettagli SQL.
  if(key==='prenotazioni'&&error.code==='23P01'){
   const corsiaId=String(changes.corsia_id??'');
   const {data:corsia}=await supabase.from('corsie').select('numero').eq('id',corsiaId).maybeSingle();
   const params=new URLSearchParams({msg:'corsia_occupata'});
   if(corsia?.numero!==undefined&&corsia.numero!==null)params.set('corsia',String(corsia.numero));
   if(typeof changes.inizio==='string')params.set('inizio',changes.inizio);
   if(typeof changes.fine==='string')params.set('fine',changes.fine);
   return {error:`Corsia${params.get('corsia')?' '+params.get('corsia'):''} già prenotata${params.get('inizio')&&params.get('fine')?' dalle '+formatRome(params.get('inizio')!)+' alle '+formatRome(params.get('fine')!):' nell’intervallo richiesto'}. Scegli un’altra corsia o modifica l’orario.`,field:'corsia_id'};
  }
  if(key==='prenotazioni'&&error.code==='23505')return {error:"Questa corsia è già associata alla lezione."};
  if(key==='iscrizioni'&&['P3851','P3852'].includes(error.code??''))return {error:'I requisiti dell’iscrizione non sono verificati. Apri la scheda del corso per completarli o autorizzare una riserva.'};
  if(key==='iscrizioni'&&error.code==='P3413')return {error:"Il socio non soddisfa i requisiti di iscrizione."};
  if(key==='addebiti'&&error.code==='P3412')return {error:id?'La quota non può essere riassegnata.':'Seleziona un’iscrizione attiva.'};
  if(key==='anagrafiche'&&error.code==='P3512')return {field:'codice_fiscale',error:'Identità incompleta potenzialmente già presente. Verifica le anagrafiche esistenti prima di registrare una nuova persona.',href:'/gestionale/moduli/anagrafiche'};
  if(key==='anagrafiche'&&error.code==='23505')return {field:'codice_fiscale',error:'Un’anagrafica con questi dati esiste già. Apri l’archivio e usa quella esistente.',href:'/gestionale/moduli/anagrafiche'};
  const constraint=['23505','23P01','23503','23514'].includes(error.code??'');
  return {error:constraint?'Controlla duplicati, date e collegamenti.':'Impossibile salvare le modifiche.'};
 }
 // Ordinary notes do not change membership eligibility or financial state.
 const noteOnly=key==='adesioni'&&expectedAdhesion!==null&&changes.stato===expectedAdhesion.stato&&changes.verbale_cda_id===expectedAdhesion.verbale_cda_id;
 revalidatePath(`/gestionale/moduli/${key}`);
 if(!noteOnly)revalidatePath('/gestionale');
 if(key==='anagrafiche'&&!id){
  const href=createdMemberHref(savedRecord,personDestination);
  if(!href)return {error:'Esito non verificabile: controlla l’archivio anagrafico prima di riprovare.'};
  revalidatePath('/gestionale/soci');
  redirect(href);
 }
 if(key==='adesioni'){
  if(!noteOnly){revalidatePath('/gestionale/soci');revalidatePath('/gestionale/corsi');revalidatePath('/area-personale');revalidatePath('/area-personale/corsi');revalidatePath('/gestionale/adesioni-da-gestire');}
  if(typeof changes.persona_id==='string'&&uuid.test(changes.persona_id))revalidatePath('/gestionale/soci/'+changes.persona_id);
 }
 if(['piscine','corsie','prenotazioni'].includes(key)){
  revalidatePath('/gestionale/calendario-visivo','layout');
  const q=new URLSearchParams({msg:'salvato'});if(id)q.set('edit',id);
  for(const k of ['piscina','corsia_id','lezione']){const value=text(form,'return_'+k);if(uuid.test(value))q.set(k,value);}
  redirect('/gestionale/moduli/'+key+'?'+q.toString());
 }
 const returnPerson=text(form,'return_persona'),tab=memberTabForModule(key);
 if(tab&&uuid.test(returnPerson)&&changes.persona_id===returnPerson){revalidatePath('/gestionale/soci/'+returnPerson);redirect('/gestionale/soci/'+returnPerson+'?tab='+tab+'&msg=elemento_salvato');}
 if(key==='iscrizioni'&&id)redirect('/gestionale/corsi/'+changes.edizione_id+'?tab=allievi&msg=iscritto');
 redirect(id?errorPath(key,'salvato')+'&edit='+id:errorPath(key,'salvato'));
}

export async function deleteModuleRecord(form:FormData){
 const key=text(form,'modulo'),id=text(form,'id'),back=text(form,'back');
 const {supabase}=await requireStaff();
 const extra:Record<string,string>={richieste:'richieste',cda_componenti:'cda_componenti',cda_verbali:'cda_verbali',moduli_didattici:'moduli_didattici'};
 const mod:Module|undefined=isModuleKey(key)?modules[key]:undefined;
 const table=mod?.table??(Object.prototype.hasOwnProperty.call(extra,key)?extra[key]:undefined);
 if(!table||mod?.appendOnly||!uuid.test(id))redirect('/gestionale?msg=permessi');
 const path=back==='calendario'?'/gestionale/calendario-visivo':back==='soci'?'/gestionale/soci':back==='richieste'?'/gestionale/richieste':back==='organi'?'/organi-sociali':back==='cda_archivio'?'/organi-sociali/archivio':back==='didattica'?'/gestionale/programmi-didattici':back==='corsi'?'/gestionale/corsi':back==='incassi'?'/gestionale/incassi':back.startsWith('corso:')&&uuid.test(back.slice(6))?`/gestionale/corsi/${back.slice(6)}`:back.startsWith('socio:')&&uuid.test(back.slice(6))?`/gestionale/soci/${back.slice(6)}`:`/gestionale/moduli/${key}`;
 if(form.get('conferma')!=='on')redirect(`${path}?msg=elimina_conferma`);
 const {error}=key==='listino'?await supabase.from('listino_corsi').delete().eq('id',id).select('id').single():key==='edizioni'?await removeCourseEdition(supabase,id):await supabase.rpc('rimuovi_record_gestionale',{p_tabella:table,p_id:id});
 revalidatePath('/', 'layout');
 redirect(`${path}?msg=${error?(['23503','P3414','P0001'].includes(error.code)?'elimina_collegati':'database'):'eliminato'}`);
}
