import test from 'node:test';
import assert from 'node:assert/strict';
import { month, period, group } from '../lib/admissions.ts';
import { matchesLocalSearch, localSearchTerms } from '../lib/search-match.ts';

const s = { id: 's', periodo_dal: '2027-03-01', periodo_al: '2027-03-31', data_seduta: '2027-04-15' };
const a = {
  stato: 'disponibile',
  presentata_il: '2027-03-25',
  verificata_il: '2027-03-26',
  dal: '2026-09-01',
  al: '2027-08-31',
};
test('Calendario civile, cambio anno e periodo della seduta', () => {
  assert.deepEqual(month('2027-01-21', -1), { from: '2026-12-01', to: '2026-12-31' });
  assert.equal(month('2028-02-01').to, '2028-02-29');
  assert.deepEqual(period(s, '2026-12-30'), month('2027-03-01'));
});
test('Nessuna preselezione per arretrati, riserve, verifiche future o altra stagione', () => {
  const status = (row) => group({ ...a, ...row }, s, s.periodo_dal, s.periodo_al);
  assert.equal(status({}), 'current');
  assert.equal(status({ presentata_il: '2026-12-21' }), 'backlog');
  assert.equal(status({ presentata_il: '2027-04-01', verificata_il: '2027-04-03' }), 'later');
  for (const change of [
    { verificata_il: '2027-04-16' },
    { presentata_il: '2027-04-16' },
    { verificata_il: null },
    { al: '2027-04-14' },
    { stato: 'respinta' },
    { stato: 'annuale' },
    { stato: 'verificare' },
    { data_delibera: '2027-04-16' },
  ])
    assert.equal(status(change), 'excluded');
  assert.equal(status({ seduta_id: 'y' }), 'reserved');
  assert.equal(status({ seduta_id: 's' }), 'agenda');
});
test('Nominativi in ordine libero, più parole e apostrofi', () => {
  for (const term of ['BACILE', 'MATTIA', 'Mattia bacile', 'bàcile   Mattia', 'mat Baci'])
    assert(matchesLocalSearch('Bacile Mattia', localSearchTerms(term)));
  for (const term of ["De D'Angelo", 'Dangelo   ANDR', 'angélo maria'])
    assert(matchesLocalSearch('De D’Angelo Andrea Maria', localSearchTerms(term)));
  assert(!matchesLocalSearch('Bacile Mario', localSearchTerms('Bacile Mattia')));
});
