'use server';
import { requireAdmin } from '@/lib/security';
import { createAuthAdmin } from '@/lib/supabase/admin';
import { startTrial, advance, source, QA_PATH, MARK, TrialError, type Trial } from '@/lib/cda-simulation';
import { buildCdaModel, renderCdaPdf, renderCdaDocx } from '@/lib/cda-beta-docs';
import { redirect, notFound } from 'next/navigation';
import { UUID } from '@/lib/cda-beta';
import { revalidatePath } from 'next/cache';

export async function saveTrial(id: string, revision: number, f: FormData) {
  const { user, supabase } = await requireAdmin();
  if (process.env.CDA_V14_BETA !== '1' || typeof id !== 'string' || !UUID.test(id) || !Number.isSafeInteger(revision))
    notFound();
  const op = String(f.get('op')),
    writer = createAuthAdmin()?.from('cda_simulazioni');
  const url = QA_PATH + '?id=' + id;
  let result = url;
  let closed = false;
  try {
    if (!writer) throw new TrialError('Archivio di prova non configurato.');
    if (op === 'avvia' && revision === 0) {
      const oggi = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(new Date());
      const { error } = await writer.insert({ id, autore: user.id, prova: startTrial(oggi) });
      if (error) result = QA_PATH + '?msg=aggiorna';
    } else {
      const { data: row } = await supabase
        .from('cda_simulazioni')
        .select('prova')
        .eq('id', id)
        .eq('autore', user.id)
        .eq('archiviata', false)
        .eq('revisione', revision)
        .maybeSingle();
      if (!row) throw new TrialError('La prova è cambiata. Verifica gli ultimi dati salvati.');
      const t = row.prova as Trial;
      const update: Record<string, unknown> = { revisione: revision + 1 };
      if (op === 'archivia') {
        update.archiviata = true;
        result = QA_PATH;
      } else if (op === 'genera' || op === 'guasto') {
        if (!t.chiusa) throw new TrialError('Concludi prima la seduta di prova.');
        const model = buildCdaModel(source(t), { kind: 'bozza' });
        model.marker = MARK;
        model.title = 'SIMULAZIONE DEL CONSIGLIO DIRETTIVO';
        model.number = 'QA';
        model.official = false;
        model.notes = [
          'Esercitazione riservata. Nessun effetto associativo. Nessuna firma richiesta.',
          'F = favorevoli alla proposta, C = contrari, A = astenuti.',
        ];
        // Fault injected only in the transient test model. The real PDF font cannot encode this symbol.
        if (op === 'guasto') model.title += ' 🧪';
        try {
          const pdf = await renderCdaPdf(model);
          if (op === 'guasto') throw Error('Guasto simulato');
          update.pdf = pdf.toString('base64');
          update.word = renderCdaDocx(model).toString('base64');
          t.eventi.push('documenti');
          result = url + '#documenti';
        } catch {
          t.eventi.push('errore_pdf');
          result = url + '&msg=errore_pdf#documenti';
        }
        update.prova = t;
      } else {
        update.prova = advance(t, f);
        const step: Record<string, string> = {
          invia: 'verifica',
          verifica: 'verifica',
          crea: 'domande',
          riserva_ammissioni: 'agenda',
          modifica: 'agenda',
          rimuovi: 'verifica',
          presenze: 'presenze',
          apri: 'deliberazioni',
          delibera: 'riepilogo',
          chiudi: 'documenti',
        };
        result += '#' + step[op];
      }
      let q = writer
        .update(update)
        .eq('id', id)
        .eq('autore', user.id)
        .eq('archiviata', false)
        .eq('revisione', revision);
      if (op !== 'archivia') q = q.is('pdf', null);
      const { data, error } = await q.select('id').maybeSingle();
      if (error || !data) result = url + '&msg=aggiorna';
      else if (op === 'chiudi') closed = true;
    }
  } catch (e) {
    result =
      url +
      '&msg=' +
      (e instanceof TrialError
        ? e.message.includes('maggioranza')
          ? 'maggioranza'
          : e.message.includes('motivazione')
            ? 'motivo'
            : 'verifica'
        : 'aggiorna');
  }
  if (closed) {
    const next = new FormData();
    next.set('op', f.get('errore') === 'on' ? 'guasto' : 'genera');
    await saveTrial(id, revision + 1, next);
  }
  revalidatePath(QA_PATH);
  redirect(result);
}
