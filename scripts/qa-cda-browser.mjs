import { chromium, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Client } from 'pg';
const e = process.env,
  baseURL = 'http://127.0.0.1:3314',
  root = '/organi-sociali/cda-v14',
  folder = e.QA_WORK_DIR;
assert.equal(e.QA_ISOLATED_ENV, 'true');
assert.equal(e.NEXT_PUBLIC_SUPABASE_URL, 'http://127.0.0.1:54321');
assert.equal(e.NEXT_PUBLIC_SITE_URL, baseURL);
assert.equal(e.QA_DB_URL, 'postgres://postgres@127.0.0.1:54322/sesto_test_cda');
assert.equal(e.SC_STRUCTURAL_RPC + '/' + e.SC_STRUCTURAL_RPC_RELEASE, 'false/false');
assert.equal(e.SESTO_EMAIL_MODE, 'simulate');
const db = new Client({ connectionString: e.QA_DB_URL });
await db.connect();
const accounts = JSON.parse(readFileSync(folder + '/cda-accounts.json'));
const val = async (q, p) => Object.values((await db.query(q, p)).rows[0])[0];
const today = await val("select (now() at time zone 'Europe/Rome')::date::text");
const browser = await chromium.launch({ executablePath: e.QA_CHROMIUM_PATH });
let p;
async function login(role) {
  if (p) await p.context().close();
  const acc = accounts[role];
  assert.match(acc.email, /@example.invalid$/);
  p = await browser.newPage({ baseURL, viewport: { width: 1366, height: 900 } });
  p.setDefaultTimeout(7500);
  p.on('pageerror', (err) => console.log('pageerror', err.message.slice(0, 128)));
  await p.goto('/accedi');
  await p.locator('input[name=email]').first().fill(acc.email);
  await p.locator('input[name=password]').fill(acc.password);
  await p.getByRole('button', { name: 'Accedi', exact: true }).click();
  await p.waitForURL((u) => !['/accedi', '/smista', '/'].includes(u.pathname));
  console.log('login', role, new URL(p.url()).pathname);
}
const pass = (s) => console.log('PASS', s);
const text = () => p.locator('body').innerText();
const form = (op) => p.locator('form').filter({ has: p.locator('input[name=op][value="' + op + '"]') });
const field = (f, k) => f.locator('[name="' + k + '"]');
const btn = (name) => p.getByRole('button', { name, exact: true });
async function submit(f) {
  const response = p.waitForResponse((r) => r.request().method() === 'POST' && r.url().startsWith(baseURL));
  await f.locator('button:not([type=button])').last().click();
  const res = await response;
  await res.finished();
  await p.waitForTimeout(1050);
  assert.equal(new URL(p.url()).searchParams.get('msg'), 'ok', p.url());
}
async function create(date = today, dal = today.slice(0, 8) + '01', al = date) {
  await p.goto(root + '?tab=sedute');
  const f = form('crea_seduta');
  await field(f, 'data_seduta').fill(date);
  await field(f, 'periodo_dal').fill(dal);
  await field(f, 'periodo_al').fill(al);
  await field(f, 'luogo').fill('Sede sintetica');
  await field(f, 'eletti').selectOption('3');
  await field(f, 'verifica_ref').fill('Assetto sintetico di collaudo');
  await submit(f);
  return new URL(p.url()).searchParams.get('id');
}
async function size(width) {
  await p.setViewportSize({ width, height: 900 });
  await p.waitForTimeout(200);
  await p.screenshot({ path: folder + '/cda-' + width + '.png' });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow ' + width);
  pass('viewport ' + width);
}
const mode = process.argv[2];
try {
  await login(mode === 'applicant' ? 'nuovo' : 'segreteria');
  if (mode === 'applicant') {
    await p.goto('/richiesta/nuova');
    const data = {
      nome: 'Collaudo',
      cognome: 'Richiedente',
      data_nascita: '2014-06-02',
      luogo_nascita: 'Modena',
      provincia_nascita: 'MO',
      stato_nascita: 'Italia',
      indirizzo: 'Via sintetica',
      civico: '14/A',
      cap: '41100',
      comune: 'Modena',
      provincia_residenza: 'MO',
      stato_residenza: 'Italia',
      telefono: '3330000000',
      nome_tutore: 'Ada',
      cognome_tutore: 'Collaudo',
    };
    for (const [k, v] of Object.entries(data)) await field(p, k).fill(v);
    await field(p, 'parentela_tutore').selectOption({ index: 1 });
    for (const k of ['flag_statuto', 'flag_privacy']) await field(p, k).check();
    await btn('Controlla e invia').click();
    await btn('Conferma e invia alla segreteria').click();
    await p.waitForURL(/richiesta\/stato/);
    assert.equal(
      await val(
        "select count(*)::int from richieste where utente_id=$1 and stato='inviata' and nome_tutore is not null and corso_edizione_id is null",
        [accounts.nuovo.id],
      ),
      1,
    );
    pass('T01 T36');
  }
  if (mode === 'first') {
    await p.goto('/gestionale/richieste?q=mattia%20bacile');
    assert.match(await text(), /BÀCILE/i);
    assert.doesNotMatch(await text(), /Conferma attivazione/);
    await p.getByRole('link', { name: 'Apri pratica', exact: true }).last().click();
    await expect(p.getByText('Inserisci in seduta').first()).toBeVisible();
    pass('T39');
    const id = await val("select id from richieste where stato='inviata' and cognome ilike '%33'");
    if (id) {
      await p.goto('/gestionale/richieste/' + id);
      await p.locator('[name=verifiche_confermate]').check();
      await p.locator('button[value=approvata]').click();
      await expect(p.getByText('Inserisci in seduta').first()).toBeVisible();
      pass('T02');
    }
    await p.goto(root + '?tab=ammissioni');
    const q = p.locator('#domande input[type=search]');
    for (const term of ['Mattia', 'BACILE', 'Mattia BACILE', 'bacile mattia', 'Mattia  Bàcile']) {
      await q.fill(term);
      await expect(p.locator('#domande tbody tr').first()).toContainText(/BÀCILE/i);
    }
    await q.fill('Simulazione 33');
    await expect(p.locator('#domande tbody tr').first()).toContainText(/33/);
    pass('T03-T07');
    await q.fill('');
    for (const width of [1366, 820, 390]) await size(width);
    await size(1280);
    if (!(await val('select count(*)::int from cda_sedute'))) {
      const sid = await create();
      assert(sid);
      pass('T08');
    }
  }
  if (mode === 'create') {
    assert(await create());
    pass('T08');
  }
  const sid = await val(
    "select id from cda_sedute where data_seduta=current_date and stato<>'annullata' order by registrata_il desc limit 1",
  );
  const detail = root + '?tab=sedute&id=' + sid;
  if (mode === 'cancel') {
    const prior = await val('select (current_date-6)::text');
    const yesterday = await create(prior, prior, prior);
    await expect(p.locator('#domande')).toContainText('0 disponibili');
    pass('T11');
    const cancel = async () => {
      await p.getByText('Annulla seduta senza deliberazioni', { exact: true }).click();
      const f = form('annulla_seduta');
      await field(f, 'atto_ref').fill('Annullamento prova sintetica');
      await field(f, 'conferma').check();
      await submit(f);
    };
    assert(yesterday);
    await cancel();
    const pending = await create();
    await p.locator('#domande summary').filter({ hasText: 'arretrate' }).click();
    await p.locator('#domande details input[type=checkbox]').first().check();
    await submit(form('riserva_ammissioni'));
    await expect(p.locator('#anteprima article')).toHaveCount(4);
    pass('inclusione arretrata e ritorno rinvio');
    await login('segreteria');
    await p.goto(root + '?tab=sedute&id=' + pending);
    await expect(p.locator('#anteprima article')).toHaveCount(4);
    pass('T49');
    await cancel();
    assert.equal(await val('select count(*)::int from cda14_private.coda_ammissioni(null)'), 4);
    pass('T40');
  }
  if (mode === 'board') {
    const people = (await db.query("select id,nome from persone where cognome ilike 'consiglio' order by nome")).rows;
    assert.equal(people.length, 3);
    for (let i = 0; i < 5; i++) {
      const op = i < 3 ? 'crea_mandato' : 'crea_carica',
        person = people[i % 3],
        role = i === 3 ? 'presidente' : 'segretario';
      const mid = await val('select id from cda_mandati where persona_id=$1', [person.id]).catch(() => null);
      if ((i < 3 && mid) || (i >= 3 && (await val('select exists(select from cda_cariche where carica=$1)', [role]))))
        continue;
      await p.goto(root + '?tab=mandati&q=Consiglio&ritorno=' + sid);
      const f = form(op);
      await field(f, 'persona_id').selectOption(person.id);
      await field(f, 'dal').fill(today);
      await field(f, 'al').fill(Number(today.slice(0, 4)) + 1 + today.slice(4));
      if (i >= 3) {
        await field(f, 'carica').selectOption(role);
        await field(f, 'mandato_id').selectOption(mid);
      }
      await field(f, 'atto_ref').fill('Solo QA nomina ' + i);
      await submit(f);
    }
    pass('T19');
    await p.goto(detail);
    const f = form('salva_presenze');
    for (const person of people) await field(f, 'presence_' + person.id).selectOption('presente');
    await field(f, 'presiede').selectOption(people[0].id);
    await field(f, 'verbalizza').selectOption(people[1].id);
    await submit(f);
    await expect(p.getByText(/Quorum numerico raggiunto/).first()).toBeVisible();
    pass('T20 T21');
  }
  async function download(label, path) {
    const [file] = await Promise.all([
      p.waitForEvent('download'),
      p.getByRole('link', { name: label, exact: true }).first().click(),
    ]);
    await file.saveAs(folder + '/' + path);
    assert(readFileSync(folder + '/' + path).length > 1000);
  }
  if (mode === 'agenda') {
    await p.goto(detail);
    await download('Anteprima preparatoria PDF', 'agenda.pdf');
    await download('Anteprima preparatoria Word', 'agenda.docx');
    pass('T28');
  }
  if (mode === 'vote') {
    await p.goto(detail);
    if (await form('apri_seduta').count()) {
      const f = form('apri_seduta');
      await field(f, 'ora').fill('00:10');
      await submit(f);
    }
    const f = form('delibera');
    if (!(await val('select count(*)::int from cda_esiti_domande'))) {
      await expect(f.locator('[name=adesione]:checked')).toHaveCount(0);
      for (const [i, outcome] of ['ammessa', 'respinta', 'rinviata'].entries()) {
        const block = f.locator('fieldset').nth(i);
        await block.locator('input').check();
        await block.locator('select[name^=esito_]').selectOption(outcome);
        if (i === 1) await block.locator('textarea').fill('Motivazione sintetica di prova senza effetti reali');
        for (const v of await block.locator('select[name^=voto_]').all()) await v.selectOption('favorevole');
      }
      await field(f, 'modo').selectOption('seduta_gia_avvenuta');
      await field(f, 'atto_ref').fill('Prova isolata 1');
      await field(f, 'conferma').check();
      await submit(f);
      assert.equal(await val('select count(*)::int from cda_esiti_domande'), 3);
      pass('T22 T23 T24');
    }
    if ((await val('select count(*)::int from cda_esiti_domande')) === 3) {
      await field(f, 'cumulativa').check();
      await btn('Includi tutte nella votazione').click();
      for (const v of await f.locator('select[name^=voto_]').all()) await v.selectOption('favorevole');
      await field(f, 'modo').selectOption('seduta_gia_avvenuta');
      await field(f, 'atto_ref').fill('Prova isolata 2');
      await field(f, 'conferma').check();
      await submit(f);
      assert.equal(await val('select count(*)::int from cda_esiti_domande'), 31);
      pass('Ammissioni cumulative');
    }
  }
  if (mode === 'close') {
    await p.goto(detail);
    const f = form('chiudi_seduta');
    if (await f.count()) {
      await field(f, 'ora').fill('00:25');
      await submit(f);
    }
    await p.reload();
    await download('PDF registrato', 'verbale.pdf');
    await download('Word registrato', 'verbale.docx');
    pass('T29 T30 T31');
  }
  if (mode === 'results') {
    await p.goto(root + '?tab=libro&q=mattia%20bacile');
    await expect(p.locator('body')).toContainText(/BÀCILE/i);
    assert.equal(await val('select count(*)::int from qualifiche_associative'), 29);
    pass('T25');
    const person = await val('select persona_id from richieste where utente_id=$1', [accounts.user0.id]);
    await p.goto('/gestionale/soci/' + person + '?tab=adesioni');
    await expect(p.locator('body')).toContainText(/Adesione già attiva/);
    assert.equal(await val('select count(*)::int from tesseramenti'), 0);
    assert.equal(await val('select count(*)::int from certificati_medici'), 0);
    pass('T26 T37 T38');
    await login('user0');
    await p.goto('/richiesta/stato');
    await expect(p.locator('body')).toContainText('Socio attivo');
    await p.goto('/area-personale');
    assert.match(await text(), /Adesione\s+attiva/i);
    assert.match(await text(), /Ammissione deliberata dal CdA/);
    pass('T27');
  }
  if (mode === 'roles') {
    for (const role of ['segreteria', 'amministratore', 'consigliere_cda', 'user0', 'istruttore']) {
      if (role !== 'segreteria') await login(role);
      await p.goto(root + '?tab=ammissioni');
      const can = await p.locator('#domande').count();
      assert.equal(!!can, ['segreteria', 'amministratore'].includes(role));
      if (role === 'consigliere_cda') {
        const linked = await val('select exists(select from collegamenti_persone where utente_id=$1)', [
          accounts[role].id,
        ]);
        if (!linked) {
          assert.match(await text(), /permessi/);
          await db.query(
            "insert into collegamenti_persone(utente_id,persona_id,relazione) select $1,persona_id,'titolare' from cda_mandati order by id limit 1",
            [accounts[role].id],
          );
          await p.goto(root + '?tab=sedute');
        }
        assert.match(await text(), /Sedute e verbali/);
        assert.equal(await form('crea_seduta').count(), 0);
      }
      console.log('PASS accesso', role, new URL(p.url()).pathname);
    }
  }
  if (mode === 'regression') {
    const concluded = await val("select id from cda_sedute where stato='conclusa' limit 1");
    await p.goto(root + '?tab=sedute&id=' + concluded);
    await expect(p.getByText('PDF registrato').first()).toBeVisible();
    assert.equal(await form('delibera').count(), 0);
    await p.reload();
    assert.equal(await form('delibera').count(), 0);
    await p.goto(root + '?tab=sedute&q=Mattia%20bacile');
    await expect(p.locator('a[href*="' + concluded + '"]').first()).toBeVisible();
    await p.goto(root + '?tab=ammissioni&q=Mattia%20bacile');
    await expect(p.locator('#domande')).toContainText('Domande del periodo (0)');
    pass('T32');
    await login('user0');
    await p.goto('/area-personale/profilo');
    const input = (name) => p.locator('input[name="' + name + '"]').first();
    await expect(input('provincia_residenza')).toBeVisible();
    await expect(input('ente_appartenenza_id')).toHaveCount(0);
    await input('comune').fill('firenze');
    await expect(input('provincia_residenza')).toHaveValue('FI');
    await input('civico').fill('12/t');
    await expect(input('civico')).toHaveValue('12/T');
    await btn('Salva modifiche').click();
    await expect(p.locator('.sc-profile-actions [role=status]')).toHaveText('Modifiche salvate correttamente.');
    await login('user0');
    await p.goto('/area-personale/profilo');
    await expect(input('provincia_residenza')).toHaveValue('FI');
    await expect(input('civico')).toHaveValue('12/T');
    pass('T50');
  }
  if (mode === 'interruption') {
    const target = await create();
    const other = await create();
    const open = (id) => p.goto(root + '?tab=sedute&id=' + id);
    await open(target);
    const f = form('riserva_ammissioni');
    await expect(p.locator('#domande')).toContainText('3 selezionate');
    const interrupted = new Promise((resolve) => {
      p.route('**/cda-v14*', async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        const response = await route.fetch({ maxRedirects: 0 });
        await route.abort('connectionreset');
        resolve(response.status());
      });
    });
    await f.locator('button:not([type=button])').last().click();
    assert([200, 303].includes(await interrupted));
    await login('segreteria');
    await open(target);
    await expect(p.locator('#anteprima article')).toHaveCount(3);
    pass('T41');
    await open(other);
    await expect(p.locator('#domande')).toContainText('Domande del periodo (0)');
    await expect(p.locator('#domande')).toContainText('Domande arretrate da deliberare (1)');
    assert.equal(await val('select count(*)::int from cda14_private.agenda_ammissioni where rilasciata_il is null'), 3);
    pass('T33');
    for (const id of [other, target]) {
      await open(id);
      await p.getByText('Annulla seduta senza deliberazioni', { exact: true }).click();
      const f = form('annulla_seduta');
      await field(f, 'atto_ref').fill('Fine collaudo di interruzione');
      await field(f, 'conferma').check();
      await submit(f);
    }
  }
  if (mode === 'annual') {
    const adh = async (id, label, confirm) => {
      const url = '/gestionale/soci/' + id + '?tab=adesioni';
      await p.goto(url);
      const f = p
        .locator('details')
        .filter({ has: p.locator('input[name=tipo_adesione]') })
        .last();
      await f.locator('summary').first().click();
      await expect(f).toContainText(label);
      await field(f, 'conferma_adesione').check();
      await f.getByRole('button', { name: confirm, exact: true }).click();
      await p.waitForURL((u) => u.searchParams.get('msg')?.startsWith('adesione_'));
      await p.goto(url);
    };
    const manual = await val(
      "insert into persone(cognome,nome,data_nascita) values('Manuale','Sintetico','1998-02-14') returning id",
    );
    await adh(manual, 'Nuova ammissione', 'Registra adesione da perfezionare');
    assert.doesNotMatch(await text(), /Conferma attivazione/);
    await p.goto(root + '?tab=pratiche&q=Sintetico');
    const f = form('classifica').first();
    await field(f, 'categoria').selectOption('nuova_manualizzata');
    await field(f, 'presentata_il').fill(today);
    await field(f, 'evidenza_ref').fill('Domanda cartacea sintetica');
    await submit(f);
    assert.equal(
      await val('select categoria from provenienza_adesioni join adesioni on id=adesione_id where persona_id=$1', [
        manual,
      ]),
      'nuova_manualizzata',
    );
    pass('T35');
    const person = await val('select persona_id from richieste where utente_id=$1', [accounts.user0.id]);
    await db.query(
      "with old as(update stagioni set attiva=false where attiva returning al) insert into stagioni(nome,dal,al,attiva) select 'Prova rinnovo',al+1,al+366,true from old",
    );
    await adh(person, 'Rinnova adesione', 'Registra adesione da perfezionare');
    await adh(person, 'Attiva adesione', 'Conferma attivazione');
    assert.equal(await val("select count(*)::int from adesioni where persona_id=$1 and stato='attiva'", [person]), 2);
    assert.equal(await val('select count(*)::int from qualifiche_associative where persona_id=$1', [person]), 1);
    assert.equal(
      await val('select count(*)::int from cda14_private.coda_ammissioni(null) where persona_id=$1', [person]),
      0,
    );
    pass('T34');
  }
  if (mode === 'reserve') {
    await p.goto(detail);
    const queue = p.locator('#domande');
    await expect(queue).toContainText('Domande del periodo (33)');
    await expect(queue).toContainText('Domande arretrate da deliberare (1)');
    pass('T09 T10 T12');
    await btn('Deseleziona tutti').click();
    await btn('Seleziona tutti (33)').click();
    await btn('Successiva').click();
    await queue.locator('tbody input').first().uncheck();
    await expect(queue).toContainText('32 selezionate');
    await btn('Precedente').click();
    await expect(queue).toContainText('32 selezionate');
    pass('T13 T14 T15');
    await submit(form('riserva_ammissioni'));
    await p.reload();
    await expect(p.locator('#anteprima article')).toHaveCount(32);
    pass('T16 T17');
    const del = form('rilascia_ammissione').last();
    await del.locator('input[type=checkbox]').check();
    await submit(del);
    await expect(p.locator('#anteprima article')).toHaveCount(31);
    pass('T18');
  }
} catch (err) {
  console.error(err.message.slice(0, 700), p?.url(), (await text()).slice(-800));
  process.exitCode = 1;
} finally {
  await browser.close();
  await db.end();
}
