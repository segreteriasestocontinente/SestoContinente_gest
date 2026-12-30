export type Application = {
  id: string;
  persona_id: string;
  richiesta_id: string | null;
  nome: string;
  cognome: string;
  stagione: string;
  presentata_il: string | null;
  verificata_il: string | null;
  dal: string;
  al: string;
  categoria: string;
  impronta: string | null;
  seduta_id: string | null;
  esito: string | null;
  data_delibera: string | null;
  ultima_seduta: string | null;
  stato:
    | 'in_seduta'
    | 'modificata'
    | 'disponibile'
    | 'respinta'
    | 'rinviata'
    | 'manuale'
    | 'storico'
    | 'annuale'
    | 'verificare';
};
export type Meeting = {
  id: string;
  data_seduta: string;
  periodo_dal: string | null;
  periodo_al: string | null;
  stato: string;
  confermata: boolean;
};
export type Register = { oggi: string; configurato: boolean; sedute: Meeting[]; posizioni: Application[] };
export function month(day: string, offset = 0) {
  const [y, m] = day.split('-').map(Number);
  const iso = (d: number) => new Date(Date.UTC(y, m - 1 + offset, d)).toISOString().slice(0, 10);
  return { from: iso(1), to: new Date(Date.UTC(y, m + offset, 0)).toISOString().slice(0, 10) };
}
export function period(s: Meeting | null, today: string) {
  if (s?.periodo_dal && s.periodo_al) return { from: s.periodo_dal, to: s.periodo_al };
  return month(s?.data_seduta ?? today, s ? -1 : 0);
}
export function group(a: Application, s: Meeting | null, from: string, to: string) {
  if (a.seduta_id) return a.seduta_id === s?.id ? 'agenda' : 'reserved';
  if (a.stato !== 'disponibile' || !a.presentata_il || !a.verificata_il) return 'excluded';
  if (s) {
    if (
      a.presentata_il > s.data_seduta ||
      a.verificata_il > s.data_seduta ||
      s.data_seduta < a.dal ||
      s.data_seduta > a.al ||
      (a.data_delibera && a.data_delibera > s.data_seduta)
    )
      return 'excluded';
    if (s.periodo_al && a.presentata_il > s.periodo_al) return 'later';
  }
  if (to && a.presentata_il > to) return 'later';
  return a.presentata_il < from || !!(s?.periodo_dal && a.presentata_il < s.periodo_dal) ? 'backlog' : 'current';
}
export function reason(a: Application, s: Meeting | null) {
  if (a.stato === 'modificata') return 'Pratica cambiata. Rimuovila dalla seduta e controlla i dati.';
  if (a.stato === 'respinta') return 'Respinta dal CdA. Consulta la deliberazione.';
  if (a.stato === 'rinviata') return 'Rinviata. Concludi la seduta precedente.';
  if (a.stato === 'manuale') return 'Domanda manuale documentata. Apri la seduta per esaminarla.';
  if (a.stato === 'storico') return 'Verifica il verbale storico.';
  if (a.stato === 'annuale') return 'Verifica l’adesione annuale.';
  if (a.stato === 'verificare') return 'Verifica provenienza, unicità della domanda e qualifica.';
  if (s && (a.dal > s.data_seduta || s.data_seduta > a.al)) return 'Stagione diversa. Verifica la posizione annuale.';
  return 'Data della domanda, verifica o rinvio successiva alla seduta.';
}
