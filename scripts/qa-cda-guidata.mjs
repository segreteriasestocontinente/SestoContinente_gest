import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { writeFileSync, readFileSync } from 'node:fs';
import { Client } from 'pg';
import assert from 'node:assert/strict';
const e = process.env;
assert.equal(e.QA_ISOLATED_ENV, 'true');
assert.equal(e.NEXT_PUBLIC_SUPABASE_URL, 'http://127.0.0.1:54321');
assert.equal(e.NEXT_PUBLIC_SITE_URL, 'http://127.0.0.1:3314');
assert.equal(e.SC_STRUCTURAL_RPC + '/' + e.SC_STRUCTURAL_RPC_RELEASE, 'false/false');
assert.equal(e.SESTO_EMAIL_MODE, 'simulate');
const url = new URL(e.QA_DB_URL);
assert.equal(url.host, '127.0.0.1:54322');
assert.equal(url.pathname, '/sesto_test_cda');
assert(!url.search);
const db = new Client({ connectionString: url.href }),
  api = (key) => createClient(e.NEXT_PUBLIC_SUPABASE_URL, key, { auth: { persistSession: false } }),
  admin = api(e.SUPABASE_SERVICE_ROLE_KEY),
  staff = api(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
const file = e.QA_WORK_DIR + '/cda-accounts.json';
async function ok(r) {
  let x = await r;
  if (x.error) throw x.error;
  return x.data;
}
const val = async (q, p) => Object.values((await db.query(q, p)).rows[0])[0];
const rpc = (op, args = {}) => staff.rpc('cda_beta', { p_op: op, p_args: args });
await db.connect();
try {
  if (process.argv[2] === 'seed') {
    const a = {};
    assert.equal(await val('select count(*) from auth.users'), '0');
    await db.query('update stagioni set dal=current_date-120,al=current_date+200 where attiva');
    await db.query("insert into cda14_private.renderer_key_beta(id,secret) values(true,decode($1,'hex'))", [
      e.CDA_V14_RENDER_KEY,
    ]);
    for (const role of [
      'segreteria',
      'amministratore',
      'consigliere_cda',
      'istruttore',
      'nuovo',
      ...Array.from({ length: 34 }, (_, i) => 'user' + i),
    ]) {
      const account = { email: 'cda-' + randomUUID() + '@example.invalid', password: randomUUID() + '!Ax3' },
        { user } = await ok(admin.auth.admin.createUser({ ...account, email_confirm: true }));
      a[role] = { ...account, id: user.id };
      writeFileSync(file, JSON.stringify(a), { mode: 0o600 });
      if (!role.startsWith('user') && role !== 'nuovo') {
        await db.query('insert into ruoli_utente(utente_id,ruolo) values($1,$2)', [user.id, role]);
        if (role === 'segreteria') {
          await ok(staff.auth.signInWithPassword(account));
          assert.equal((await ok(rpc('scope'))).staff, true);
        }
        continue;
      }
      if (role === 'nuovo') continue;
      const i = +role.slice(4),
        surname =
          i === 0
            ? 'BÀCILE'
            : i === 1
              ? 'D’Angelo'
              : i === 2
                ? 'Lunghissimo Cognome Composto Della Provincia di Collaudo'
                : 'Simulazione ' + String(i).padStart(2, '0');
      const q = (
        await db.query(
          "insert into public.richieste(utente_id,stato,nome,cognome,data_nascita,luogo_nascita,indirizzo,cap,comune,telefono,presa_visione,informativa_versione,flag_statuto,flag_privacy,versione_statuto,versione_privacy,inviata_il) values($1,'inviata','Mattia',$2,'1990-01-01','Modena','Via sintetica originale','41100','Modena','0000000000',true,'2024',true,true,'2024','2024',now()-$3*interval '1 day') returning id,modificato_il::text as modified",
          [user.id, surname, i === 1 ? 45 : 2],
        )
      ).rows[0];
      if (i === 33) continue;
      const r = await ok(
        staff.rpc('decidi_domanda_sempl', {
          p_id: q.id,
          p_stato: 'inviata',
          p_modificato: q.modified,
          p_esito: 'approvata',
          p_messaggio: '',
          p_nota: 'QA',
          p_conferma: true,
          p_persona: null,
          p_richiesta: randomUUID(),
        }),
      );
      if (!i) {
        const res = await staff.rpc('transizione_adesione_sempl', {
          p_tipo: 'attiva',
          p_persona: r.persona_id,
          p_stagione: r.stagione_id,
          p_id: r.adesione_id,
          p_revisione: 1,
          p_conferma: true,
          p_richiesta: randomUUID(),
        });
        assert.equal(res.error?.code, 'P3902');
        console.log('PASS blocco P3902');
      }
    }
    for (const name of ['Primo', 'Secondo', 'Terzo'])
      await db.query("insert into persone (cognome,nome,data_nascita) values('Consiglio',$1,'1980-03-04')", [name]);
  } else {
    const { email, password } = JSON.parse(readFileSync(file)).segreteria;
    await ok(staff.auth.signInWithPassword({ email, password }));
  }
  const board = await ok(rpc('coda_ammissioni', { vista: 'quadro' }));
  console.log('Posizioni', board.posizioni.length, 'Sedute', board.sedute.length);
  if (process.argv[2] === 'integrity') {
    const d = (
      await db.query(
        'select d.id operazione_id,d.seduta_id,d.payload esiti,r.modo,r.atto_ref,true conferma from cda_deliberazioni d join cda14_private.registro_esiti_effettivi r on r.delibera_id=d.id order by d.registrata_il limit 1',
      )
    ).rows[0];
    assert.equal((await ok(rpc('delibera', d))).ripetizione, true);
    assert((await rpc('delibera', { ...d, operazione_id: randomUUID() })).error);
    assert.equal(await val('select count(*)::int from qualifiche_associative'), 29);
    assert.equal(await val('select count(*)::int from cda_esiti_domande'), 31);
    console.log('PASS T32');
    const modalita = await val('select modalita from cda_sedute limit 1');
    const create = async () =>
      (
        await ok(
          rpc('crea_seduta', {
            data_seduta: board.oggi,
            modalita,
            luogo: 'Prova locale',
            eletti: 3,
            verifica_ref: 'Assetto QA',
          }),
        )
      ).id;
    const one = await create(),
      two = await create();
    const { id, richiesta_id, impronta } = board.posizioni.find((x) => x.stato === 'disponibile');
    const reserve = (seduta_id) =>
      rpc('riserva_ammissioni', { seduta_id, conferma: true, elenco: [{ id, richiesta_id, impronta }] });
    try {
      await ok(reserve(one));
      await ok(reserve(one));
      assert((await reserve(two)).error);
      assert.equal(
        await val(
          'select count(*)::int from cda14_private.agenda_ammissioni where adesione_id=$1 and rilasciata_il is null',
          [id],
        ),
        1,
      );
      console.log('PASS T33 doppio invio e altra seduta');
    } finally {
      for (const id of [one, two]) await ok(rpc('annulla_seduta', { id, atto_ref: 'Fine collaudo', conferma: true }));
    }
    const a = JSON.parse(readFileSync(file)).user0;
    for (const name of ['qa-residenza-approvazione', 'qa-anagrafiche-rls']) {
      const sql = readFileSync('scripts/' + name + '.sql', 'utf8').replace(
        "email='socio@sestocontinente.test'",
        "id='" + a.id + "'",
      );
      await db.query(sql);
    }
    console.log('PASS T50');
  }
  if (!board.sedute.length) {
    assert.equal(board.posizioni.filter((p) => p.stato === 'disponibile').length, 33);
    for (const q of ['mattia bacile', 'Bacile   Mattia', 'Dangelo', 'D’Angelo'])
      assert.equal((await ok(rpc('coda_ammissioni', { q }))).items.length, 1);
    console.log('PASS ricerca SQL');
  }
} finally {
  await db.end();
}
