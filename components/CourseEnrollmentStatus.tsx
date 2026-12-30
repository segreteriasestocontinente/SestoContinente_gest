import {randomUUID} from 'node:crypto';
import {StatusBadge} from '@/components/ui/Primitives';
import EditForm from '@/components/EditForm';
import {saveCourseFipsas,verifyCourseLearner} from '@/app/istruttore/corsi/actions';

export type CourseEnrollmentStatus={
 iscrizione_id:string;persona_id:string;nome:string;cognome:string;
 stato_associativo:string;stato_fipsas:string;
 numero:string|null;emessa:string|null;scade:string|null;revisione:number|null;
 puo_registrare:boolean|null;scadenza_manuale:boolean|null;
};

const memberLabels:Record<string,string>={
 socio_attivo:'Socio attivo',qualifica_corrente:'Qualifica associativa attiva',in_attesa_ratifica:'In attesa di approvazione CdA',in_seduta:'Inserita in seduta',rinviata:'Rinviata',verifica_amministrativa:'Verifica amministrativa in corso',respinta:'Domanda respinta',cessata:'Qualifica cessata',
};
export function AssociationStatus({status}:{status?:string|null}){
 return <StatusBadge tone={status==='socio_attivo'?'success':status==='in_attesa_ratifica'?'warning':status==='respinta'?'danger':'neutral'}>
  {status?memberLabels[status]??'Adesione non acquisita':'Stato associativo non disponibile'}
 </StatusBadge>;
}
const cardLabels:Record<string,string>={
 valida:'FIPSAS valida',scaduta:'FIPSAS scaduta',sospesa:'FIPSAS sospesa',da_completare:'FIPSAS da completare',assente:'FIPSAS mancante',
};
export function FipsasStatus({status}:{status?:string|null}){
 return <StatusBadge tone={status==='valida'?'success':status==='scaduta'||status==='sospesa'?'danger':'warning'}>
  {status?cardLabels[status]??'FIPSAS non verificabile':'FIPSAS non verificabile'}
 </StatusBadge>;
}
export function CourseFipsasForm({course,row}:{course:string;row:CourseEnrollmentStatus}){
 if(!row.puo_registrare||row.stato_fipsas==='sospesa')return null;
 const person=row.nome+' '+row.cognome;
 return <details><summary>{row.numero?'Modifica tessera FIPSAS':'Registra tessera FIPSAS'}</summary>
  <EditForm className="stack" action={saveCourseFipsas}>
   <input type="hidden" name="edizione_id" value={course}/>
   <input type="hidden" name="iscrizione_id" value={row.iscrizione_id}/>
   <input type="hidden" name="operazione_id" value={randomUUID()}/>
   <input type="hidden" name="revisione" value={row.revisione??''}/>
   <label>Numero FIPSAS<input name="numero" required maxLength={200} defaultValue={row.numero??''} aria-label={'Numero FIPSAS · '+person}/></label>
   <label>Data di emissione<input type="date" name="emessa_il" required defaultValue={row.emessa??''} aria-label={'Data di emissione · '+person}/></label>
   {row.scadenza_manuale&&<label>Scadenza<input type="date" name="scade_il" required defaultValue={row.scade??''} aria-label={'Scadenza · '+person}/></label>}
   <button className="button">Salva tessera</button>
  </EditForm>
 </details>;
}
export function CourseChecksForm({course,enrollment,staff=false}:{course:string;enrollment:string;staff?:boolean}){
 return <details><summary>Verifica requisiti didattici</summary><EditForm className="stack" action={verifyCourseLearner}>
  <input type="hidden" name="edizione_id" value={course}/>
  <input type="hidden" name="iscrizione_id" value={enrollment}/>
  {staff&&<input type="hidden" name="origine" value="segreteria"/>}
  <label className="check-label"><input type="checkbox" name="requisiti_specifici_verificati" required/> Requisiti specifici verificati</label>
  <label className="check-label"><input type="checkbox" name="tutore_verificato"/> Autorizzazione del tutore verificata (se minore)</label>
  <button className="button">Salva verifica</button>
 </EditForm></details>;
}
