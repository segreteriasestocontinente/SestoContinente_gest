import { ROOT } from '@/lib/cda-beta';
import { type Register, month } from '@/lib/admissions';
import { ButtonLink, Alert } from '@/components/ui/Primitives';
export function Setup({ sid }: { sid?: string }) {
  return (
    <Alert tone="warning">
      Per completare la verbalizzazione è necessario configurare i componenti e le cariche del Consiglio Direttivo. Puoi
      preparare la bozza.{' '}
      <ButtonLink href={ROOT + '?tab=mandati' + (sid ? '&ritorno=' + sid : '')}>
        Configura Consiglio Direttivo
      </ButtonLink>
    </Alert>
  );
}
export function Board({ board }: { board: Register }) {
  const waiting = board.posizioni.filter((a) => a.stato === 'disponibile'),
    closed = board.sedute.filter((s) => s.stato === 'conclusa');
  const facts = [
    ['Domande in attesa', waiting.length],
    ['Di cui arretrate', waiting.filter((a) => a.presentata_il! < month(board.oggi).from).length],
    ['Inserite in seduta', board.posizioni.filter((a) => a.seduta_id).length],
    ['Sedute in preparazione', board.sedute.filter((s) => s.stato === 'preparazione').length],
    ['Verbali da completare', closed.filter((s) => !s.confermata).length],
    ['Verbali confermati', closed.filter((s) => s.confermata).length],
  ];
  return (
    <section className="sc-card stack cda-flow">
      <h2>Ammissioni e verbali</h2>
      <div className="cda-facts">
        {facts.map(([label, count]) => (
          <div key={label}>
            <strong>{count}</strong>
            {label}
          </div>
        ))}
      </div>
      {!board.configurato && <Setup />}
      <div className="sc-row-actions">
        <ButtonLink href={ROOT + '?tab=ammissioni'}>Prepara verbale ammissione soci ({waiting.length})</ButtonLink>
        <ButtonLink variant="secondary" href={ROOT + '?tab=sedute#nuova'}>
          Nuova seduta
        </ButtonLink>
      </div>
    </section>
  );
}
