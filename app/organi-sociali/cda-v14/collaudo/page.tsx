import { randomUUID } from 'node:crypto';
import { requireAdmin, formatDate } from '@/lib/security';
import { notFound } from 'next/navigation';
import { ROOT, UUID } from '@/lib/cda-beta';
import { PageHeader, Alert, ButtonLink } from '@/components/ui/Primitives';
import { Queue } from '@/components/cda-beta/Queue';
import { Ballot } from '@/components/cda-beta/Ballot';
import { QA_PATH as root, MARK, queue, members, voters, quorum, agenda, type Trial } from '@/lib/cda-simulation';
import '@/components/cda-beta/flow.css';
import { saveTrial } from './actions';
export const dynamic = 'force-dynamic';
export default async function Prova({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; pratica?: string; msg?: string }>;
}) {
  const { user, supabase } = await requireAdmin();
  if (process.env.CDA_V14_BETA !== '1') notFound();
  const { id, pratica, msg } = await searchParams;
  if (id && !UUID.test(id)) notFound();
  const list = await supabase
    .from('cda_simulazioni')
    .select('id,creata_il,archiviata')
    .eq('autore', user.id)
    .order('creata_il', { ascending: false })
    .limit(100);
  if (list.error)
    return <Alert tone="danger">Archivio di simulazione non disponibile. Le sedute ordinarie restano separate.</Alert>;
  const active = list.data.find((r) => !r.archiviata);
  const selected = id ?? active?.id;
  const { data: row } = selected
    ? await supabase
        .from('cda_simulazioni')
        .select('id,archiviata,prova,revisione')
        .eq('autore', user.id)
        .eq('id', selected)
        .maybeSingle()
    : { data: null };
  if (selected && !row) notFound();
  const t = row?.prova as Trial | undefined;
  const action = saveTrial.bind(null, row?.id ?? randomUUID(), row?.revisione ?? 0);
  const url = root + '?id=' + row?.id;
  const file = root + '/documento?id=' + row?.id + '&formato=';
  const reserved = t ? agenda(t) : [],
    changed = reserved.some((a) => a.riserva !== a.revisione);
  const current = t?.domande.find((a) => a.id === pratica);
  const primary = 'sc-button sc-button-primary',
    secondary = 'sc-button sc-button-secondary';
  const control = (op: string, label: string, person?: string, disabled = false) => (
    <form action={action}>
      <input type="hidden" name="op" value={op} />
      {person && <input type="hidden" name="pratica" value={person} />}
      <button
        disabled={disabled}
        className={['archivia', 'rimuovi', 'guasto', 'modifica'].includes(op) ? secondary : primary}
      >
        {label}
      </button>
    </form>
  );
  const status = (a: Trial['domande'][number]) => {
    const e = t?.esiti.find((x) => x.id === a.id);
    if (e)
      return e.esito === 'ammessa'
        ? 'Ammessa · qualifica e adesione simulate attive'
        : e.esito === 'respinta'
          ? 'Respinta · nessuna qualifica'
          : t?.chiusa
            ? 'Rinviata · in coda per la prossima seduta'
            : 'Rinviata';
    if (a.id === 'qa-3') return 'Esclusa · manca la dichiarazione di presa visione';
    if (a.riserva)
      return a.riserva === a.revisione ? 'Inserita in seduta' : 'Pratica modificata · rimuovi e verifica di nuovo';
    return a.verificata ? 'In attesa di approvazione CdA' : 'Da verificare';
  };
  const readonly = row?.archiviata || t?.chiusa;
  return (
    <div className="cda-flow stack">
      <PageHeader
        title="Simula ammissioni"
        eyebrow="Amministratore · COLLAUDO"
        area="secretariat"
        actions={
          <ButtonLink variant="secondary" href={ROOT}>
            Esci dalla simulazione
          </ButtonLink>
        }
      />
      <Alert tone="warning">
        {MARK}. Solo dati sintetici. Nessun effetto su persone, numeri di verbale e libro soci ufficiali.
      </Alert>
      {msg && msg !== 'errore_pdf' && (
        <Alert tone="warning">
          {msg === 'aggiorna'
            ? 'Controlla lo stato salvato prima di riprovare. Ricarica la simulazione.'
            : msg === 'maggioranza'
              ? 'Maggioranza non raggiunta. Verifica i voti di prova.'
              : msg === 'motivo'
                ? 'Inserisci una motivazione fittizia per il rigetto, massimo 500 caratteri.'
                : 'Controlla le domande, le presenze e la versione della bozza prima di procedere.'}
        </Alert>
      )}
      {current && (
        <section className="sc-card stack" id="pratica">
          <h2>Pratica · COLLAUDO {current.nome}</h2>
          <p>
            Domanda del {formatDate(current.inviata)} · revisione {current.revisione}
          </p>
          <p>{status(current)}</p>
          <ButtonLink href={url + (t?.chiusa ? '#documenti' : '#verifica')}>
            {t?.chiusa ? 'Seduta e verbale' : 'Torna alla prova'}
          </ButtonLink>
        </section>
      )}
      <section className="sc-card stack">
        <h2>Consiglio Direttivo di prova</h2>
        {t && (
          <p>
            Mandati e cariche dal {formatDate(t.dal)} al {formatDate(t.oggi.slice(0, 4) + '-12-31')} · Atto fittizio
            COLLAUDO-{row?.id.slice(0, 8)}
          </p>
        )}
        <div className="cda-facts">
          {(t?.componenti ?? members).map((m) => (
            <div key={m.id}>{m.name}</div>
          ))}
        </div>
        {!t ? (
          control('avvia', 'Configura Consiglio di prova')
        ) : (
          <p>
            {row?.archiviata ? 'Archiviata' : t.chiusa ? 'Conclusa' : 'Bozza salvata'} · Revisione {row?.revisione} ·{' '}
            {formatDate(t.oggi)}
          </p>
        )}
      </section>
      {t && !readonly && (
        <>
          {!t.domande.length ? (
            <section className="sc-card stack">
              <h2>Presentazione delle domande</h2>
              <p>
                Invia quattro pratiche di prova, di cui una arretrata e una incompleta. Nessuna comunicazione verrà
                inviata.
              </p>
              {control('invia', 'Presenta domande di prova')}
            </section>
          ) : (
            <section id="verifica" className="sc-card stack">
              <h2>Domande di adesione · simulazione</h2>
              {t.domande.map((a) => (
                <div className="sc-row-actions" key={a.id}>
                  <strong>COLLAUDO {a.nome}</strong>
                  <span>
                    {formatDate(a.inviata)} · {status(a)}
                  </span>
                  <a href={url + '&pratica=' + a.id + '#pratica'}>Apri pratica</a>
                </div>
              ))}
              {t.domande.some((a) => a.id !== 'qa-3' && !a.verificata && !a.riserva) ? (
                <form action={action} className="stack">
                  <input type="hidden" name="op" value="verifica" />
                  <label className="check-label">
                    <input type="checkbox" name="controllo" required />
                    Ho controllato le pratiche complete di prova
                  </label>
                  <button className={primary}>Conferma verifica</button>
                </form>
              ) : null}
              {!t.seduta && t.domande.some((a) => a.verificata) && (
                <>
                  <h2>1 · Prepara verbale ammissione soci</h2>
                  <p>
                    Sede di collaudo · {formatDate(t.oggi)} · Periodo dal {formatDate(t.dal)} al {formatDate(t.al)} ·
                    Atto fittizio COLLAUDO
                  </p>
                  {control('crea', 'Crea seduta e salva bozza')}
                </>
              )}
            </section>
          )}
          {t.seduta && !t.aperta && (
            <>
              <Queue key={row?.revisione} board={queue(t)} sid="qa" trialAction={action} trialUrl={url} />
              <section className="sc-card stack" id="agenda">
                <h2>Ordine del giorno e anteprima ({reserved.length})</h2>
                {reserved.map((a) => (
                  <div className="sc-row-actions" key={a.id}>
                    <strong>COLLAUDO {a.nome}</strong>
                    {status(a)}
                    {control('rimuovi', 'Rimuovi dalla seduta', a.id)}
                    {a.revisione === 1 && control('modifica', 'Simula modifica pratica', a.id)}
                  </div>
                ))}
                {changed && (
                  <Alert tone="danger">
                    Pratica modificata. Rimuovila dalla seduta, conferma di nuovo la verifica e reinseriscila. Apertura
                    sospesa.
                  </Alert>
                )}
              </section>
              <section className="sc-card stack" id="presenze">
                <h2>3 · Presenze e cariche della seduta</h2>
                <p>Presiede Ada · Verbalizza Clara · Apertura simulata ore 18.00</p>
                <form action={action} className="stack">
                  <input type="hidden" name="op" value="presenze" />
                  <div className="form-grid">
                    {t.componenti.map((m, i) => (
                      <label key={m.id}>
                        {m.name}
                        <select name={m.id} defaultValue={t.presenze[i] ?? ''} required>
                          <option value="">Non registrata</option>
                          <option value="presente">Presente</option>
                          <option value="assente">Assente</option>
                          <option value="assente_giustificato">Assente giustificato</option>
                        </select>
                      </label>
                    ))}
                  </div>
                  <button className={primary}>Salva presenze</button>
                </form>
                <p>
                  {voters(t).length} presenti su {t.componenti.length} ·{' '}
                  {quorum(t)
                    ? 'Quorum raggiunto'
                    : 'Servono almeno 3 presenti, compresi presidente e segretaria per questa prova.'}
                </p>
                {control('apri', 'Apri seduta', undefined, changed || !quorum(t) || !reserved.length)}
              </section>
            </>
          )}
          {t.aperta && reserved.length > 0 && (
            <section className="sc-card stack" id="deliberazioni">
              <h2>5 · Deliberazioni simulate</h2>
              <p>I voti sono riferiti alla proposta selezionata. Usa esclusivamente motivazioni fittizie.</p>
              <Ballot
                key={row?.revisione}
                sid="qa"
                people={reserved.map((a) => ({ id: a.id, name: 'COLLAUDO ' + a.nome }))}
                voters={voters(t)}
                operation={'qa-' + row?.revisione}
                trialAction={action}
              />
            </section>
          )}
        </>
      )}
      {t && t.esiti.length > 0 && (
        <section className="sc-card stack" id="riepilogo">
          <h2>6 · Esiti registrati nella prova</h2>
          {t.esiti.map((e) => {
            const a = t.domande.find((a) => a.id === e.id)!;
            return (
              <article key={e.id}>
                <h3>COLLAUDO {a.nome}</h3>
                <p>
                  {status(a)} · {Object.values(e.voti).filter((x) => x === 'favorevole').length} favorevoli su{' '}
                  {voters(t).length}
                </p>
                <a href={url + '&pratica=' + a.id + '#pratica'}>Apri pratica</a>
              </article>
            );
          })}
          {!readonly && !reserved.length && (
            <>
              <p>
                Chiusura simulata alle 18.30. Le decisioni resteranno salvate anche se la generazione dei documenti
                fallisce.
              </p>
              <form action={action} className="stack">
                <input type="hidden" name="op" value="chiudi" />
                <label className="check-label">
                  <input type="checkbox" name="errore" />
                  Simula errore PDF al primo tentativo
                </label>
                <button className={primary}>Concludi seduta</button>
              </form>
            </>
          )}
        </section>
      )}
      {t?.chiusa && (
        <section className="sc-card stack" id="documenti">
          <h2>Versioni documentali · archivio di prova</h2>
          {t.eventi.includes('documenti') ? (
            <>
              <p>Versione QA · PDF e Word archiviati · {t.esiti.length} esiti simulati</p>
              <div className="sc-row-actions">
                <a className={secondary} target="_blank" rel="noopener" href={file + 'pdf&inline=1'}>
                  Apri anteprima
                </a>
                <a className={primary} href={file + 'pdf'}>
                  PDF registrato
                </a>
                <a className={primary} href={file + 'docx'}>
                  Word registrato
                </a>
              </div>
            </>
          ) : (
            <>
              <Alert tone="warning">
                Generazione PDF non completata. Gli esiti sono salvati. Rigenera solo i documenti.
              </Alert>
              {!row?.archiviata && control('genera', 'Genera e registra Word + PDF')}
            </>
          )}
        </section>
      )}
      <section className="sc-card stack">
        <h2>Le mie simulazioni</h2>
        {row && !row.archiviata && (
          <details>
            <summary>Termina la prova</summary>
            <p>La simulazione resta consultabile. Potrai avviarne un’altra.</p>
            {control('archivia', 'Archivia la prova')}
          </details>
        )}
        {list.data.map((x) => (
          <a key={x.id} href={root + '?id=' + x.id}>
            {formatDate(x.creata_il)} · COLLAUDO-{x.id.slice(0, 8)} · {x.archiviata ? 'Archiviata' : 'Corrente'}
          </a>
        ))}
        {row?.archiviata && <ButtonLink href={root}>Torna alla simulazione corrente</ButtonLink>}
      </section>
    </div>
  );
}
