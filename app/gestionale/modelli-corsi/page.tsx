import Link from 'next/link';
import EditForm from '@/components/EditForm';
import {Alert,ButtonLink,EmptyState,PageHeader,StatusBadge} from '@/components/ui/Primitives';
import {DataTable} from '@/components/ui/DataTable';
import {requireStaffForRender as requireStaff} from '@/lib/security';
import {formatValue} from '@/lib/format';
import {courseName} from '@/lib/course-tools';
import {singleSearchParams} from '@/lib/module-ui';
import {uploadCourseModel} from './actions';

type Model={id:string;codice:string;titolo:string;ente:string;tipo:'ARA'|'APNEA'|'NUOTO_LIBERO';livello:number|null;creato_il:string};
type Version={id:string;modello_id:string;versione:number;fonte_nome:string;fonte_url:string;sha256:string;caricato_il:string;documenti:{id:string;nome:string;mime:string;dimensione_bytes:number}|{id:string;nome:string;mime:string;dimensione_bytes:number}[]|null};
function documentOf(version:Version){return Array.isArray(version.documenti)?version.documenti[0]??null:version.documenti;}
function SourceFields({id,sourceName=''}:{id:string;sourceName?:string}){return <>
 <label>Denominazione della fonte<input name="fonte_nome" required minLength={2} maxLength={120} defaultValue={sourceName} autoComplete="off"/></label>
 <label>URL HTTPS del documento sorgente<input id={id+'-fonte'} name="fonte_url" type="url" required maxLength={500} pattern="https://.*" placeholder="https://www.fipsas.it/…" autoComplete="off"/></label>
 <label>Documento PDF<input name="file" type="file" accept=".pdf,application/pdf" required/></label>
 <p className="tiny muted">Massimo 3 MB. Il sistema calcola il SHA-256 sui byte inviati e conserva file, fonte e versione senza sovrascrivere lo storico.</p>
 <label className="check-label"><input type="checkbox" name="conferma_fonte" required/>Ho verificato la provenienza del file e la corrispondenza con la fonte indicata.</label>
 </>;}

export default async function CourseModels({searchParams}:{searchParams:Promise<{msg?:string}>}){
 const {supabase}=await requireStaff();const {msg}=singleSearchParams(await searchParams);
 const [{data:modelData,error:modelError},{data:versionData,error:versionError}]=await Promise.all([
  supabase.from('modelli_corsi').select('id,codice,titolo,ente,tipo,livello,creato_il').order('codice'),
  supabase.from('versioni_modelli_corsi').select('id,modello_id,versione,fonte_nome,fonte_url,sha256,caricato_il,documenti(id,nome,mime,dimensione_bytes)').order('modello_id').order('versione',{ascending:false})
 ]);
 const models=(modelData??[]) as Model[],versions=(versionData??[]) as unknown as Version[];
 const failed=Boolean(modelError||versionError);
 return <>
 <PageHeader area="documents" icon="file-pdf" marine eyebrow="Corsi e didattica" title="Modelli Corsi FIPSAS" description="Archivio centralizzato dei documenti federali, con fonte verificabile e storico immutabile delle versioni." actions={<><ButtonLink href="/gestionale/corsi" variant="secondary">Gestione corsi</ButtonLink><ButtonLink href="/gestionale/istruttori" variant="secondary">Istruttori</ButtonLink></>}/>
 {msg==='salvato'&&<Alert tone="success" announce>Modello e nuova versione registrati; il file è disponibile nello storico.</Alert>}
 <Alert tone="info" title="Modello P1 non precaricato">Non è stato acquisito un originale federale ufficiale inequivocabile. Non usare programmi didattici, logbook, moduli di altri corsi o facsimili come sostituti.</Alert>
 <details className="panel" id="nuovo-modello"><summary><strong>Registra un nuovo modello</strong></summary><p>Classifica il documento per disciplina e livello. Il primo caricamento crea anche la versione 1.</p>
  <EditForm action={uploadCourseModel} className="stack" showValidationErrors><div className="form-grid">
   <label>Codice<input name="codice" required minLength={1} maxLength={20} pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,19}" autoCapitalize="characters" autoComplete="off"/></label>
   <label>Titolo<input name="titolo" required minLength={2} maxLength={150} autoComplete="off"/></label>
   <label>Disciplina<select name="tipo" required defaultValue=""><option value="" disabled>Seleziona…</option><option value="ARA">ARA</option><option value="APNEA">Apnea</option><option value="NUOTO_LIBERO">Nuoto libero</option></select></label>
   <label>Livello ARA<input name="livello" type="number" min={1} max={5} step={1}/><span className="hint">Obbligatorio per ARA; lascia vuoto per le altre discipline.</span></label>
   <SourceFields id="nuovo-modello"/>
  </div><div className="form-actions"><button type="submit" className="button">Registra modello e versione 1</button></div></EditForm>
 </details>
 {failed?<Alert tone="danger" announce>Archivio non disponibile. Riprova; nessuna modifica è stata effettuata dalla lettura.</Alert>:models.length?<section className="stack" aria-label="Archivio dei modelli">{models.map(model=>{
  const history=versions.filter(v=>v.modello_id===model.id),latest=history[0],expected=latest?.versione??0;
  return <details className="panel" id={'modello-'+model.id} key={model.id}><summary><strong>{model.codice} · {model.titolo}</strong> <span className="muted">{courseName(model.tipo,model.livello)} · {history.length} {history.length===1?'versione':'versioni'}</span></summary>
   <p><StatusBadge tone="info">{model.ente}</StatusBadge> Creato il {formatValue(model.creato_il)}. Le versioni già registrate non sono modificabili o eliminabili da questa interfaccia.</p>
   {history.length?<DataTable label={'Versioni del modello '+model.codice} mobileCards><thead><tr><th scope="col">Versione</th><th scope="col">Documento</th><th scope="col">Fonte</th><th scope="col">Integrità e data</th><th scope="col">Azioni</th></tr></thead><tbody>{history.map(version=>{const doc=documentOf(version);return <tr key={version.id}><td data-label="Versione"><strong>{version.versione}</strong></td><td data-label="Documento">{doc?.nome??'Documento non disponibile'}<br/><span className="tiny muted">{doc?Math.ceil(doc.dimensione_bytes/1024)+' KB':'—'}</span></td><td data-label="Fonte">{version.fonte_nome}<br/><a href={version.fonte_url} target="_blank" rel="noopener noreferrer nofollow">Apri la fonte originale</a></td><td data-label="Integrità e data"><code>{version.sha256}</code><br/><span className="tiny muted">{formatValue(version.caricato_il)}</span></td><td data-label="Azioni"><a className="sc-button sc-button-secondary" href={'/gestionale/modelli-corsi/'+version.id+'?download=1'}>Scarica questa versione</a></td></tr>;})}</tbody></DataTable>:<EmptyState title="Nessuna versione disponibile" description="Il modello non espone documenti scaricabili."/>}
   <details className="sc-advanced-fields"><summary>Carica una nuova versione</summary><p>La versione attesa è {expected}. Se un altro operatore salva prima, il caricamento viene rifiutato per evitare sovrascritture.</p>
    <EditForm action={uploadCourseModel} className="stack" showValidationErrors><input type="hidden" name="modello_id" value={model.id}/><input type="hidden" name="versione_attesa" value={expected}/><div className="form-grid"><SourceFields id={'versione-'+model.id} sourceName={latest?.fonte_nome}/></div><div className="form-actions"><button type="submit" className="button">Registra versione {expected+1}</button></div></EditForm>
   </details>
  </details>;
 })}</section>:<EmptyState title="Nessun modello registrato" description="Registra il primo documento soltanto dopo averne verificato fonte e integrità." action={<Link className="sc-button sc-button-primary" href="#nuovo-modello">Registra un modello</Link>}/>}
 </>;
}
