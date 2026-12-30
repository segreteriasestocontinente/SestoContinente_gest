import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advance, startTrial, queue, source, agenda, quorum } from '../lib/cda-simulation.ts';
import { group } from '../lib/admissions.ts';
const step = (s, op, values = {}) => {
  const f = new FormData();
  f.set('op', op);
  for (const [k, v] of Object.entries(values)) for (const x of [].concat(v)) f.append(k, x);
  return advance(s, f);
};
const setup = () => step(step(step(startTrial('2026-12-30'), 'invia'), 'verifica', { controllo: 'on' }), 'crea');
const reserve = (s, i, extra = {}) =>
  step(s, 'riserva_ammissioni', {
    adesione: 'qa-' + i,
    conferma: '1',
    ['richiesta_qa-' + i]: 'qa-' + i,
    ['impronta_qa-' + i]: String(s.domande[i].revisione),
    ...extra,
  });
const present = (s, n) =>
  step(s, 'presenze', Object.fromEntries(s.componenti.map((m, i) => [m.id, i < n ? 'presente' : 'assente'])));
test('T51 e T53: variazione dopo la riserva, arretrati e dichiarazione assente', () => {
  let s = setup();
  const b = queue(s);
  assert.deepEqual(
    b.posizioni.map((a) => group(a, b.sedute[0], s.dal, s.al)),
    ['current', 'current', 'backlog', 'excluded'],
  );
  assert.throws(() => reserve(s, 3));
  assert.throws(() => reserve(s, 2));
  assert.throws(() => reserve(s, 0, { adesione: 'adesione-ordinaria' }));
  s = present(reserve(s, 0), 3);
  assert.throws(() => reserve(s, 0));
  s = step(s, 'modifica', { pratica: 'qa-0' });
  assert.equal(queue(s).posizioni[0].stato, 'modificata');
  assert.throws(() => step(s, 'apri'));
  s = step(s, 'rimuovi', { pratica: 'qa-0' });
  assert.throws(() => reserve(s, 0));
  s = step(s, 'verifica', { controllo: 'on' });
  assert.throws(() => reserve(s, 0, { 'impronta_qa-0': '1' }));
  assert(step(reserve(s, 0), 'apri').aperta);
});
test('T52 e T55: quorum, voto esplicito, esiti irrepetibili e ricostruzione dalla stessa seduta', () => {
  let s = reserve(reserve(reserve(setup(), 0), 1), 2, { 'arretrata_qa-2': '1' });
  assert(!quorum(present(s, 2)));
  assert.throws(() => step(present(s, 2), 'apri'));
  s = step(present(s, 3), 'apri');
  assert.throws(() => step(s, 'delibera'));
  const votes = { adesione: ['qa-0', 'qa-1', 'qa-2'], conferma: '1', modo: 'in_seduta', atto_ref: 'COLLAUDO' };
  for (const [i, esito] of ['ammessa', 'respinta', 'rinviata'].entries()) {
    votes['esito_qa-' + i] = esito;
    for (let j = 0; j < 3; j++) votes['voto_qa-' + i + '_qa-consiglio-' + j] = j === 2 ? 'astenuto' : 'favorevole';
  }
  assert.throws(() => step(s, 'delibera', votes));
  votes['motivo_qa-1'] = 'Motivo di prova';
  s = step(s, 'delibera', votes);
  assert.equal(agenda(s).length, 0);
  assert.throws(() => step(s, 'delibera', votes));
  s = step(s, 'chiudi');
  assert.deepEqual(source(s), source(structuredClone(s)));
  assert.equal(source(s).deliberazioni[0].esiti.filter((e) => e.qualifica_id).length, 1);
  assert.throws(() => step(s, 'chiudi'));
});
