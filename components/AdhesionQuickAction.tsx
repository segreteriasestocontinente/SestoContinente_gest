import {register} from '@/lib/admissions-server';
import {NextStep} from '@/components/cda-beta/NextStep';
import EditForm from '@/components/EditForm';
import CancelEditButton from '@/components/CancelEditButton';
import {guidedAdhesionAction} from '@/app/gestionale/soci/adesioni-actions';
import type {GuidedChoice} from '@/lib/adhesion-workflow';
export default async function AdhesionQuickAction({choice,persona}:{choice:GuidedChoice;persona:string}){
 const transition=choice.kind==='attiva'||choice.kind==='riattiva';
 if(transition&&process.env.CDA_V14_BETA==='1'){
  const row=(await register())?.posizioni.find(a=>a.id===choice.membership?.id&&a.persona_id===persona)
  if(row?.stato!=='annuale'&&!(row?.stato==='storico'&&choice.membership?.verbale_cda_id))return <NextStep row={row}/>
 }
 // A changed operation/revision is a new transaction: reset uncontrolled inputs,
 // details visibility and the EditForm idempotency request ID by remounting only this subtree.
 const operationKey=JSON.stringify([persona,choice.season.id,choice.kind,choice.membership?.id??null,choice.membership?.revisione_sempl??null]);
 return <details key={operationKey} className="sc-advanced-fields"><summary className="sc-button sc-button-secondary">{choice.label}</summary>
 <EditForm action={guidedAdhesionAction} identifyRequest className="stack" successHref={'/gestionale/soci/'+persona+'?tab=adesioni&msg='+(transition?'adesione_attivata':'adesione_creata')}>
  <input type="hidden" name="tipo_adesione" value={choice.kind}/>
  <input type="hidden" name="persona_id" value={persona}/>
  <input type="hidden" name="stagione_id" value={choice.season.id}/>
  <input type="hidden" name="adesione_id" value={choice.membership?.id??''}/>
  <input type="hidden" name="revisione_sempl" value={choice.membership?.revisione_sempl??''}/>
  <p><strong>{choice.season.nome}</strong> · {transition?'Attivazione dell’adesione esistente':'Nuova adesione da perfezionare; lo storico resta invariato'}.</p>
  <p className="tiny muted">Quote, tesseramenti, certificati e dichiarazioni devono essere verificati separatamente. Nessun rinnovo automatico.</p>
  <label className="check-label"><input type="checkbox" name="conferma_adesione" required/><span>{transition?'Ho verificato le condizioni associative e statutarie applicabili e l’eventuale delibera; confermo l’attivazione.':'Confermo di registrare questa adesione da perfezionare, senza attivarla.'}</span></label>
  <div className="form-actions"><button type="submit" className="button">{transition?'Conferma attivazione':'Registra adesione da perfezionare'}</button><CancelEditButton/></div>
 </EditForm></details>;
}
