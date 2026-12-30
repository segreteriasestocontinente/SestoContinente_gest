import { ButtonLink } from '@/components/ui/Primitives';
import { ROOT } from '@/lib/cda-beta';
import { reason, type Application } from '@/lib/admissions';

export function NextStep({ row, compact = false }: { row?: Application; compact?: boolean }) {
  if (!row)
    return (
      <p>
        Verifica il collegamento della domanda in{' '}
        <ButtonLink variant="secondary" href={ROOT + '?tab=pratiche'}>
          Adesioni da perfezionare
        </ButtonLink>
      </p>
    );
  if (row.seduta_id || row.stato === 'rinviata' || row.stato === 'respinta')
    return (
      <>
        {!compact && (
          <p>{row.stato === 'in_seduta' ? 'Domanda già inserita nell’ordine del giorno.' : reason(row, null)}</p>
        )}
        <ButtonLink href={ROOT + '?tab=sedute&id=' + (row.seduta_id || row.ultima_seduta)}>Apri seduta</ButtonLink>
      </>
    );
  if (row.stato === 'disponibile')
    return (
      <>
        {!compact && (
          <p>
            La segreteria ha verificato la domanda. Per completare l’ammissione occorre la deliberazione del Consiglio
            Direttivo.
          </p>
        )}
        <ButtonLink href={ROOT + '?tab=ammissioni&pratica=' + row.richiesta_id}>Inserisci in seduta</ButtonLink>
      </>
    );
  return (
    <>
      <p>{reason(row, null)}</p>
      <ButtonLink
        variant="secondary"
        href={row.stato === 'storico' ? '/organi-sociali' : ROOT + '?tab=pratiche&q=' + encodeURIComponent(row.cognome)}
      >
        Verifica pratica
      </ButtonLink>
    </>
  );
}
