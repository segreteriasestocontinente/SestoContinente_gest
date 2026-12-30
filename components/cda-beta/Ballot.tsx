'use client';
import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { cdaAction } from './actions';
type Person = { id: string; name: string };
const choices = ['favorevole', 'contrario', 'astenuto'];
function Confirm({ qa }: { qa: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button className="sc-button sc-button-primary" disabled={pending}>
      {pending ? 'Verifica in corso…' : qa ? 'Registra deliberazioni simulate' : 'Registra deliberazioni effettive'}
    </button>
  );
}
export function Ballot({
  sid,
  operation,
  people,
  voters,
  trialAction,
}: {
  sid: string;
  operation: string;
  people: Person[];
  voters: Person[];
  trialAction?: (data: FormData) => Promise<void>;
}) {
  const [selected, select] = useState<string[]>([]),
    [joint, setJoint] = useState(false);
  const votes = (id: string) =>
    voters.map((v) => (
      <label key={v.id}>
        {v.name}
        <select name={'voto_' + id + '_' + v.id} required defaultValue="">
          <option value="">{trialAction ? 'Voto simulato' : 'Voto effettivo'}</option>
          {choices.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
    ));
  return (
    <form action={trialAction ?? cdaAction} className="stack">
      <input type="hidden" name="op" value="delibera" />
      <input type="hidden" name="id" value={sid} />
      <input type="hidden" name="operazione_id" value={operation} />
      {voters.map((v) => (
        <input key={v.id} type="hidden" name="votante" value={v.id} />
      ))}
      <label className="check-label">
        <input
          type="checkbox"
          name="cumulativa"
          value="1"
          checked={joint}
          onChange={(e) => {
            setJoint(e.target.checked);
            select([]);
          }}
        />
        Il Consiglio ha votato un’unica proposta di ammissione per più persone
      </label>
      {joint && (
        <fieldset>
          <legend>Voto comune sulle sole ammissioni selezionate</legend>
          <p>Registra le eccezioni separatamente. Cambiando modalità la selezione si azzera.</p>
          {votes('gruppo')}
        </fieldset>
      )}
      <div className="sc-row-actions">
        <button type="button" className="sc-button sc-button-secondary" onClick={() => select(people.map((p) => p.id))}>
          Includi tutte nella votazione
        </button>
        <button type="button" className="sc-button sc-button-secondary" onClick={() => select([])}>
          Azzera selezione
        </button>
      </div>
      {people.map((p) => (
        <fieldset key={p.id} className="sc-card">
          <label className="check-label">
            <input
              type="checkbox"
              name="adesione"
              value={p.id}
              checked={selected.includes(p.id)}
              onChange={(e) => select(e.target.checked ? [...selected, p.id] : selected.filter((id) => id !== p.id))}
            />
            {p.name}
          </label>
          {selected.includes(p.id) && !joint && (
            <>
              <label>
                Proposta
                <select name={'esito_' + p.id} defaultValue="" required>
                  <option value="">Seleziona</option>
                  <option value="ammessa">Ammissione</option>
                  <option value="respinta">Rigetto</option>
                  <option value="rinviata">Rinvio</option>
                </select>
              </label>
              <label>
                Motivazione (obbligatoria per il rigetto)
                <textarea name={'motivo_' + p.id} maxLength={2000} />
              </label>
              {votes(p.id)}
            </>
          )}
        </fieldset>
      ))}
      {!!selected.length && (
        <>
          <h3>Riepilogo · {selected.length} pratiche</h3>
          <p>
            {people
              .filter((x) => selected.includes(x.id))
              .map((x) => x.name)
              .join(', ')}
          </p>
          {trialAction ? (
            <>
              <input type="hidden" name="modo" value="in_seduta" />
              <input type="hidden" name="atto_ref" value="COLLAUDO" />
            </>
          ) : (
            <>
              <label>
                Modalità di registrazione
                <select name="modo" required defaultValue="">
                  <option value="">Seleziona</option>
                  <option value="in_seduta">Esiti espressi nella seduta in corso</option>
                  <option value="seduta_gia_avvenuta">Delibera già avvenuta da verbalizzare</option>
                </select>
              </label>
              <label>
                Riferimento documentale della seduta / delibera effettiva
                <input name="atto_ref" required maxLength={500} />
              </label>
            </>
          )}
          <label className="check-label">
            <input type="checkbox" name="conferma" value="1" required />
            {trialAction
              ? 'Confermo gli esiti e i voti della simulazione. Nessuna modifica ai registri ufficiali.'
              : 'Confermo gli esiti e i voti effettivamente espressi. Le ammissioni aggiornano subito il libro soci e le adesioni.'}
          </label>
          <Confirm qa={!!trialAction} />
        </>
      )}
    </form>
  );
}
