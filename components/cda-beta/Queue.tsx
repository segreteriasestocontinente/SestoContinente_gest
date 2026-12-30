'use client';
import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import Link from 'next/link';
import { localSearchTerms, matchesLocalSearch } from '@/lib/search-match';
import { month, period, group, reason, type Application, type Register } from '@/lib/admissions';
import { cdaAction } from './actions';
const root = '/organi-sociali/cda-v14';
const day = (v: string | null) => (v ? v.split('-').reverse().join('/') : '—');
const name = (a: Application) => a.cognome + ' ' + a.nome;
const button = 'sc-button sc-button-secondary';
function Commit({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="sc-button sc-button-primary" disabled={pending || disabled}>
      {pending ? 'Salvataggio…' : 'Inserisci selezionate in seduta'}
    </button>
  );
}
export function PeriodFields() {
  const [dates, set] = useState({ from: '', to: '' });
  return (
    <>
      <label>
        Data
        <input
          name="data_seduta"
          type="date"
          required
          onChange={(e) => {
            if (e.target.value) set(month(e.target.value, -1));
          }}
        />
      </label>
      <label>
        Periodo domande dal
        <input
          type="date"
          name="periodo_dal"
          required
          value={dates.from}
          onChange={(e) => set({ ...dates, from: e.target.value })}
        />
      </label>
      <label>
        Al
        <input
          type="date"
          name="periodo_al"
          required
          min={dates.from}
          value={dates.to}
          onChange={(e) => set({ ...dates, to: e.target.value })}
        />
      </label>
    </>
  );
}
export function Queue({
  board,
  sid = '',
  trialAction,
  trialUrl,
  focus = '',
  query = '',
}: {
  board: Register;
  sid?: string;
  trialAction?: (data: FormData) => Promise<void>;
  trialUrl?: string;
  focus?: string;
  query?: string;
}) {
  const open = board.sedute.filter((s) => ['preparazione', 'convocata', 'in_corso'].includes(s.stato));
  const [meeting, choose] = useState(sid);
  const s = open.find((x) => x.id === meeting) ?? null;
  const [dates, setDates] = useState(period(s, board.oggi));
  const focused = board.posizioni.find((a) => a.richiesta_id === focus);
  const [q, search] = useState(query),
    [page, go] = useState(0);
  const [choices, change] = useState<Record<string, boolean>>({});
  const rows = board.posizioni.filter((a) => a.stato !== 'annuale');
  const terms = localSearchTerms(q);
  const bucket = (a: Application) => group(a, s, dates.from, dates.to);
  const visible = rows.filter((a) => matchesLocalSearch(name(a), terms));
  const current = visible.filter((a) => bucket(a) === 'current'),
    older = visible.filter((a) => bucket(a) === 'backlog');
  const eligible = rows.filter((a) => ['current', 'backlog'].includes(bucket(a)));
  const checked = (a: Application) =>
    choices[a.id] ?? (bucket(a) === 'current' && (!focus || a.richiesta_id === focus));
  const selected = eligible.filter(checked);
  const reserved = rows.filter((a) => bucket(a) === 'agenda');
  const limit = 100 - reserved.length;
  const invalid = !!dates.from && (!dates.to || dates.from > dates.to);
  const setGroup = (items: Application[], yes: boolean) =>
    change((prev) => ({ ...prev, ...Object.fromEntries(items.map((a) => [a.id, yes])) }));
  const reset = (next: typeof dates) => {
    setDates(next);
    change({});
    go(0);
  };
  const listing = (items: Application[]) =>
    items.length ? (
      <table>
        <thead>
          <tr>
            <th>Pratica</th>
            <th>Domanda</th>
            <th>Verifica</th>
            <th>Stagione</th>
            <th>Stato</th>
          </tr>
        </thead>
        <tbody>
          {items.map((a) => (
            <tr key={a.id}>
              <td>
                <label className="check-label">
                  <input type="checkbox" checked={checked(a)} onChange={(e) => setGroup([a], e.target.checked)} />
                  <strong>{name(a)}</strong>
                </label>
                <Link
                  target="_blank"
                  href={
                    trialUrl ? trialUrl + '&pratica=' + a.id + '#pratica' : '/gestionale/richieste/' + a.richiesta_id
                  }
                >
                  Apri pratica
                </Link>
              </td>
              <td data-field="Domanda">{day(a.presentata_il)}</td>
              <td data-field="Verifica">{day(a.verificata_il)}</td>
              <td data-field="Stagione">{a.stagione}</td>
              <td data-field="Stato">{a.esito === 'rinviata' ? 'Rinviata' : 'Verificata'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    ) : (
      <p>Nessuna domanda in questo gruppo.</p>
    );
  return (
    <section className="sc-card stack cda-flow" id="domande">
      <h2>{sid ? '2 · Domande da esaminare' : 'Prepara verbale ammissione soci'}</h2>
      <p>La selezione prepara solo l’ordine del giorno. Le decisioni si registrano durante o dopo la seduta.</p>
      {!sid && (
        <div className="sc-row-actions">
          <label>
            1 · Seduta
            <select
              value={meeting}
              onChange={(e) => {
                choose(e.target.value);
                reset(period(open.find((x) => x.id === e.target.value) ?? null, board.oggi));
              }}
            >
              <option value="">Scegli una seduta</option>
              {open.map((x) => (
                <option key={x.id} value={x.id}>
                  {day(x.data_seduta)} · {x.stato.replaceAll('_', ' ')} · {day(x.periodo_dal)} – {day(x.periodo_al)}
                </option>
              ))}
            </select>
          </label>
          <Link className={button} href={root + '?tab=sedute#nuova'}>
            Nuova seduta
          </Link>
        </div>
      )}
      {focus && (
        <p>
          Pratica richiesta · {focused ? name(focused) : 'non disponibile'}. Se è arretrata, selezionala esplicitamente.
        </p>
      )}
      <div className="sc-row-actions">
        <button className={button} type="button" onClick={() => reset(period(s, board.oggi))}>
          Periodo della seduta
        </button>
        <button className={button} type="button" onClick={() => reset(month(board.oggi))}>
          Mese corrente
        </button>
        <button className={button} type="button" onClick={() => reset(month(board.oggi, -1))}>
          Mese precedente
        </button>
        <button className={button} type="button" onClick={() => reset({ from: '', to: '' })}>
          Tutte le domande in attesa
        </button>
      </div>
      <div className="sc-row-actions">
        <label>
          Dal
          <input type="date" value={dates.from} onChange={(e) => reset({ ...dates, from: e.target.value })} />
        </label>
        <label>
          Al
          <input type="date" value={dates.to} onChange={(e) => reset({ ...dates, to: e.target.value })} />
        </label>
        <label>
          Cerca nominativo
          <input
            type="search"
            value={q}
            placeholder="Nome o cognome"
            onChange={(e) => {
              search(e.target.value);
              go(0);
            }}
          />
        </label>
      </div>
      {invalid && <p role="alert">Completa l’intervallo con una data finale valida.</p>}
      <p>
        Il cambio di periodo o seduta ricalcola la selezione. La ricerca conserva le scelte anche sulle altre pagine.
      </p>
      <div className="sc-row-actions">
        <button type="button" className={button} onClick={() => setGroup(current, true)}>
          Seleziona tutti ({current.length})
        </button>
        <button type="button" className={button} onClick={() => setGroup(eligible, false)}>
          Deseleziona tutti
        </button>
      </div>
      <h3>Domande del periodo ({current.length})</h3>
      {listing(current.slice(page * 25, page * 25 + 25))}
      {current.length > 25 && (
        <div className="sc-row-actions">
          <button className={button} disabled={!page} onClick={() => go(page - 1)}>
            Precedente
          </button>
          Pagina {page + 1} di {Math.ceil(current.length / 25)}
          <button className={button} disabled={(page + 1) * 25 >= current.length} onClick={() => go(page + 1)}>
            Successiva
          </button>
        </div>
      )}
      {!!older.length && (
        <details open={!!focus}>
          <summary>Domande arretrate da deliberare ({older.length})</summary>
          <p>Seleziona solo quelle che il Consiglio esaminerà in questa seduta.</p>
          {listing(older)}
        </details>
      )}
      {(['reserved', 'excluded', 'later'] as const).map((key, i) => {
        const items = visible.filter((a) => bucket(a) === key);
        return items.length ? (
          <details key={key}>
            <summary>
              {['Inserite in altre sedute', 'Pratiche escluse o da verificare', 'Successive al periodo'][i]} (
              {items.length})
            </summary>
            {items.map((a) => (
              <p key={a.id}>
                <strong>{name(a)}</strong> · {day(a.presentata_il)} · {a.stagione} ·{' '}
                {key === 'excluded'
                  ? trialUrl && !a.verificata_il
                    ? a.id === 'qa-3'
                      ? 'Domanda incompleta. Manca la dichiarazione di presa visione.'
                      : 'Verifica di segreteria da ripetere.'
                    : reason(a, s)
                  : ''}{' '}
                <Link
                  href={
                    trialUrl
                      ? trialUrl + '&pratica=' + a.id + '#pratica'
                      : a.seduta_id
                        ? root + '?tab=sedute&id=' + a.seduta_id
                        : a.richiesta_id
                          ? '/gestionale/richieste/' + a.richiesta_id
                          : root + '?tab=pratiche&q=' + encodeURIComponent(a.cognome)
                  }
                >
                  {a.seduta_id ? 'Apri seduta' : 'Apri pratica'}
                </Link>
              </p>
            ))}
          </details>
        ) : null;
      })}
      <form action={trialAction ?? cdaAction} className="stack">
        <input type="hidden" name="op" value="riserva_ammissioni" />
        <input type="hidden" name="seduta_id" value={meeting} />
        <input type="hidden" name="conferma" value="1" />
        <p aria-live="polite">
          <strong>
            {eligible.length} {eligible.length === 1 ? 'disponibile' : 'disponibili'} · {selected.length}{' '}
            {selected.length === 1 ? 'selezionata' : 'selezionate'}
          </strong>{' '}
          · {reserved.length} già in seduta
        </p>
        <details>
          <summary>Rivedi selezione ({selected.length})</summary>
          {selected.map((a) => (
            <p key={a.id}>
              {name(a)} · {day(a.presentata_il)}
            </p>
          ))}
        </details>
        {selected.map((a) => (
          <div hidden key={a.id}>
            <input type="hidden" name="adesione" value={a.id} />
            <input type="hidden" name={'richiesta_' + a.id} value={a.richiesta_id!} />
            <input type="hidden" name={'impronta_' + a.id} value={a.impronta!} />
            {bucket(a) === 'backlog' && <input type="hidden" name={'arretrata_' + a.id} value="1" />}
          </div>
        ))}
        {!s ? (
          <p>Scegli o crea una seduta per salvare la bozza.</p>
        ) : selected.length > limit ? (
          <p role="alert">
            Massimo 100 domande per agenda. Rimangono {limit} posti. Riduci la selezione prima di salvare.
          </p>
        ) : null}
        <Commit disabled={!s || !selected.length || selected.length > limit || invalid} />
      </form>
    </section>
  );
}
