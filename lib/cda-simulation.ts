import type { Application, Register } from './admissions';
export const QA_PATH = '/organi-sociali/cda-v14/collaudo';
export const MARK = 'COLLAUDO — DOCUMENTO PRIVO DI VALIDITÀ UFFICIALE';
export const members = [
  'Ada • Presidente',
  'Bruno • Vicepresidente',
  'Clara • Segretaria',
  'Dario • Consigliere',
  'Elena • Consigliera',
].map((label, i) => ({ name: 'COLLAUDO ' + label, id: 'qa-consiglio-' + i }));
export const applicants = ['Alba', 'Bianca', 'Carlo', 'Diego'];
type Item = { id: string; nome: string; inviata: string; verificata: boolean; revisione: number; riserva?: number };
type Vote = { id: string; esito: string; motivo: string; voti: Record<string, string> };
export type Trial = {
  oggi: string;
  dal: string;
  al: string;
  componenti: typeof members;
  domande: Item[];
  seduta: boolean;
  presenze: string[];
  aperta: boolean;
  esiti: Vote[];
  chiusa: boolean;
  eventi: string[];
};
export function startTrial(oggi: string): Trial {
  return {
    oggi,
    dal: oggi.slice(0, 8) + '01',
    al: oggi,
    componenti: members,
    domande: [],
    seduta: false,
    presenze: [],
    aperta: false,
    esiti: [],
    chiusa: false,
    eventi: ['Configurazione QA'],
  };
}
export function queue(t: Trial): Register {
  const posizioni: Application[] = t.domande
    .filter((a) => !t.esiti.some((e) => e.id === a.id))
    .map((a) => ({
      id: a.id,
      persona_id: a.id,
      richiesta_id: a.id,
      nome: a.nome,
      cognome: 'COLLAUDO',
      stagione: 'Prova ' + t.oggi.slice(0, 4),
      presentata_il: a.inviata,
      verificata_il: a.verificata ? t.oggi : null,
      dal: '2000-01-01',
      al: '2099-12-31',
      categoria: 'collaudo',
      impronta: String(a.revisione),
      seduta_id: a.riserva ? 'qa' : null,
      esito: null,
      data_delibera: null,
      ultima_seduta: null,
      stato: a.riserva
        ? a.riserva === a.revisione
          ? 'in_seduta'
          : 'modificata'
        : a.verificata
          ? 'disponibile'
          : 'verificare',
    }));
  return {
    oggi: t.oggi,
    configurato: true,
    posizioni,
    sedute: [
      { id: 'qa', periodo_dal: t.dal, periodo_al: t.al, data_seduta: t.oggi, stato: 'preparazione', confermata: false },
    ],
  };
}
export const voters = (t: Trial) => t.componenti.filter((_, i) => t.presenze[i] === 'presente');
export const quorum = (t: Trial) =>
  voters(t).length > t.componenti.length / 2 && t.presenze[0] === 'presente' && t.presenze[2] === 'presente';
export const agenda = (t: Trial) => t.domande.filter((a) => a.riserva && !t.esiti.some((e) => e.id === a.id));
export class TrialError extends Error {}
function check(
  value: unknown,
  message = 'Operazione non più disponibile. Rileggi lo stato della prova.',
): asserts value {
  if (!value) throw new TrialError(message);
}
export function advance(before: Trial, f: FormData) {
  const t = structuredClone(before),
    get = (k: string) => String(f.get(k) ?? '').trim(),
    op = get('op');
  const items = f.getAll('adesione').map(String);
  check(!t.chiusa);
  check(new Set(items).size === items.length);
  switch (op) {
    case 'invia': {
      check(!t.domande.length);
      const old = new Date(t.dal + 'T12:00Z');
      old.setUTCDate(0);
      t.domande = applicants.map((nome, i) => ({
        id: 'qa-' + i,
        nome,
        inviata: i === 2 ? old.toISOString().slice(0, 10) : t.dal,
        verificata: false,
        revisione: 1,
      }));
      break;
    }
    case 'verifica':
      check(!t.aperta && t.domande.length && get('controllo') === 'on', 'Conferma la verifica dei dati sintetici.');
      for (const a of t.domande) if (a.id !== 'qa-3') a.verificata = true;
      break;
    case 'crea':
      check(!t.seduta && t.domande.some((a) => a.verificata));
      t.seduta = true;
      break;
    case 'riserva_ammissioni':
      check(t.seduta && !t.aperta && items.length && get('conferma') === '1');
      for (const id of items) {
        const a = t.domande.find((a) => a.id === id);
        check(
          a &&
            a.verificata &&
            !a.riserva &&
            String(a.revisione) === get('impronta_' + id) &&
            get('richiesta_' + id) === id &&
            a.inviata <= t.al,
        );
        check(a.inviata >= t.dal || get('arretrata_' + id) === '1', 'Seleziona espressamente la domanda arretrata.');
        a.riserva = a.revisione;
      }
      break;
    case 'modifica':
    case 'rimuovi': {
      const a = agenda(t).find((a) => a.id === get('pratica'));
      check(a && !t.aperta);
      if (op === 'modifica') {
        check(a.revisione === 1);
        a.nome += ' QA';
        a.revisione++;
        a.verificata = false;
      } else delete a.riserva;
      break;
    }
    case 'presenze':
      check(t.seduta && !t.aperta);
      t.presenze = t.componenti.map((m) => get(m.id));
      check(t.presenze.every((p) => ['presente', 'assente', 'assente_giustificato'].includes(p)));
      break;
    case 'apri':
      check(
        t.seduta && !t.aperta && quorum(t) && agenda(t).length,
        'Verifica agenda, quorum, presidente e segretaria.',
      );
      check(
        agenda(t).every((a) => a.riserva === a.revisione && a.verificata),
        'Pratica modificata. Rimuovila, verificala e inseriscila nuovamente.',
      );
      t.aperta = true;
      break;
    case 'delibera': {
      check(
        t.aperta &&
          quorum(t) &&
          items.length &&
          get('conferma') === '1' &&
          get('modo') === 'in_seduta' &&
          get('atto_ref') === 'COLLAUDO',
      );
      const joint = get('cumulativa') === '1';
      for (const id of items) {
        const a = agenda(t).find((a) => a.id === id);
        check(a && a.verificata && a.riserva === a.revisione);
        const esito = joint ? 'ammessa' : get('esito_' + id),
          motivo = joint ? '' : get('motivo_' + id);
        check(['ammessa', 'respinta', 'rinviata'].includes(esito));
        check(
          motivo.length <= 500 && !/[^\x20-\x7e\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\r\n]/.test(motivo) && (esito !== 'respinta' || motivo),
          'Inserisci una motivazione fittizia per il rigetto, massimo 500 caratteri.',
        );
        const voti = Object.fromEntries(
          voters(t).map((m) => [m.id, get('voto_' + (joint ? 'gruppo' : id) + '_' + m.id)]),
        );
        const vv = Object.values(voti);
        check(
          vv.every((v) => ['favorevole', 'contrario', 'astenuto'].includes(v)) &&
            vv.filter((v) => v === 'favorevole').length > vv.length / 2,
          'La proposta non ha raggiunto la maggioranza. Controlla i voti di prova.',
        );
        t.esiti.push({ id, esito, motivo, voti });
      }
      break;
    }
    case 'chiudi':
      check(t.aperta && t.esiti.length && !agenda(t).length, 'Completa prima tutti gli esiti di prova.');
      t.chiusa = true;
      break;
    default:
      throw new TrialError('Operazione di prova non riconosciuta.');
  }
  t.eventi.push(op);
  return t;
}
export function source(t: Trial) {
  check(t.chiusa && t.esiti.length && quorum(t));
  return {
    schema: 'cda-v14-doc-source-2',
    seduta: {
      stato: 'conclusa',
      data_seduta: t.oggi,
      periodo_dal: t.dal,
      periodo_al: t.al,
      luogo: 'Sede di collaudo',
      modalita: 'Simulazione',
      ora_apertura: '18:00',
      ora_chiusura: '18:30',
    },
    deliberazioni: [
      {
        data: t.oggi,
        regole: { codice: 'STATUTO-2024-04-16' },
        in_carica: t.componenti.length,
        presenti: voters(t).length,
        presenze: t.componenti.map((m, i) => ({
          persona_id: m.id,
          nominativo_snapshot: m.name,
          diritto_voto: true,
          presenza: t.presenze[i],
          presiede: i === 0,
          verbalizza: i === 2,
        })),
        esiti: t.esiti.map((e) => {
          const a = t.domande.find((a) => a.id === e.id)!;
          const n = (v: string) => Object.values(e.voti).filter((x) => x === v).length;
          return {
            id: e.id,
            nome: 'COLLAUDO ' + a.nome,
            presentata_il: a.inviata,
            esito: e.esito,
            voti: e.voti,
            motivazione: e.motivo,
            favorevoli: n('favorevole'),
            contrari: n('contrario'),
            astenuti: n('astenuto'),
            ...(e.esito === 'ammessa' ? { efficacia: t.oggi, qualifica_id: 'qa-' + a.id } : {}),
          };
        }),
      },
    ],
  };
}
