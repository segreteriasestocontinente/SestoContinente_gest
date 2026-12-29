import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('Creazione e modifica socio: stesso componente provincia e fallback lato server',()=>{
 const page=read('app/gestionale/moduli/[modulo]/page.tsx');
 assert.match(page,/<ComuneProvincia key=\{f.name\} tipo="nascita"/);
 assert.match(page,/<ComuneProvincia key=\{f.name\} tipo="residenza"/);
 assert.match(read('app/module-actions.ts'),/await verificaComune\(form,'nascita'\)\?\?await verificaComune\(form,'residenza'\)/);
});
test('Istruttore: piscina associata alla lezione sia nella lista sia nel registro',()=>{
 const page=read('app/istruttore/page.tsx');
 assert.match(page,/select\('id,edizione_id,titolo,inizio,fine,piscina_id,materiale,esercizi'\)/);
 assert.match(page,/from\('piscine'\)\.select\('id,nome'\)\.in\('id',group\)/);
 assert.match(page,/poolName\(l.piscina_id\)/);assert.match(page,/poolName\(lesson.piscina_id\)/);
});
test('Panoramica socio: brevetti verificati distinti dalle richieste pendenti',()=>{
 const page=read('app/area-personale/page.tsx');
 assert.match(page,/eq\('stato_verifica','verificato'\)/);
 assert.match(page,/eq\('stato_verifica','in_attesa'\)/);
 assert.match(page,/brevetti in attesa di verifica/);
 assert.match(page,/Nessun brevetto verificato/);
});

test('Regressioni Work: doppio clic, reset solo dopo successo e data italiana',()=>{
 const drawer=read('components/ui/Drawer.tsx'),edit=read('components/EditForm.tsx'),profile=read('app/area-personale/profilo/page.tsx'),action=read('app/area-personale/profilo/actions.ts');
 assert.match(drawer,/e.detail>0&&performance.now\(\)-openedAt.current<500/);
 assert.doesNotMatch(drawer,/backdropPress/);
 assert.match(drawer,/openingTimer.current=setTimeout/);
 assert.match(drawer,/onClickCapture=\{suppressOpeningPointer\}/);
 assert.match(read('app/area-personale/corsi/page.tsx'),/<Drawer protectDoubleClick/);
 assert.match(read('scripts/member-patch-e2e.mjs'),/Doppio clic non invia automaticamente la richiesta/);
 assert.match(edit,/if\(resetOnSuccess\)\{form.reset\(\);requestId.current=null;\}/);
 assert.match(profile,/resetOnSuccess=\{!record\}/);
 assert.match(profile,/name="ottenuto_il" max=\{todayRome\(\)\}/);
 assert.match(action,/ottenuto_il>todayRome\(\)/);
});

test('QA nuova registrazione effettiva confinata a localhost con documenti versionati',()=>{
 const script=read('scripts/member-patch-e2e.mjs'),workflow=read('.github/workflows/member-patch-qa.yml');
 assert.match(script,/MEMBER_QA_LOCAL_ONLY!=='1'/);
 assert.match(script,/await rp.goto\(confirmation.href/);
 assert.match(script,/flag_privacy/);
 assert.match(script,/submitted.immagini_scelta===false/);
 assert.match(workflow,/SESTO_TEST_MODE: 'false'/);
 assert.match(workflow,/SESTO_LEGAL_MANAGED: 'true'/);
 assert.match(script,/submitted.versione_privacy===newVersion/);
 assert.match(workflow,/SC_STRUCTURAL_RPC: 'false'/);
 assert.match(workflow,/SC_STRUCTURAL_RPC_RELEASE: 'false'/);
});

test('Adesioni: attivazione diretta staff, verbale facoltativo, storico e tessera preservati',()=>{
 const action=read('app/module-actions.ts'),editor=read('app/gestionale/moduli/[modulo]/page.tsx'),qa=read('scripts/member-patch-e2e.mjs'),sql=read('supabase/migrations/20261129171500_attivazione_adesioni_staff.sql');
 assert.match(action,/await requireStaff\(\)/);
 assert.ok(action.includes("validateAdhesionEdit(id,form.get('adesione_attesa'),previous.data,changes)"));
 assert.ok(action.includes('changes.verbale_cda_id=checked.verbale'));
 assert.ok(read('lib/adhesion-edit.ts').includes('verbale:actual.verbale_cda_id??requested'));
 assert.match(action,/changes.verbale_cda_id!==expectedAdhesion.verbale_cda_id/);
 assert.doesNotMatch(action,/activation&&!changes.verbale_cda_id/);
 assert.match(read('lib/modules.ts'),/Delibera CdA \(facoltativa\)/);
 assert.match(editor,/name="conferma_adesione"/);
 assert.match(qa,/Segreteria attiva adesione dal modulo senza delibera/);
 assert.match(sql,/public.is_staff\(\)/);
 assert.match(sql,/Delibera non valida/);
 assert.match(read('app/gestionale/soci/[id]/page.tsx'),/m.tesseramenti.length===0/);
});

test('Adesioni manuali e tesseramenti mancanti: elenco derivato da adesioni reali',()=>{
 const queue=read('components/CodaAdesioni.tsx');
 assert.match(queue,/from\('adesioni'\)/);assert.ok(queue.includes('row.tesseramenti?.length===0||gestibili(row).length>0'));
 assert.ok(queue.includes("statoTessera(t,oggi)!=='valida'"));
 assert.ok(queue.includes('!Array.isArray(row.tesseramenti)'));assert.match(queue,/readError\?<Alert/);
 for(const p of ['app/gestionale/richieste/page.tsx','app/organi-sociali/page.tsx','app/gestionale/moduli/[modulo]/page.tsx'])assert.match(read(p),/<CodaAdesioni/);
 assert.match(read('app/gestionale/moduli/[modulo]/page.tsx'),/f.name==='adesione_id'&&references.adesioni\?\.some/);
});

test('Informative: pubblicazione admin, archivio privato e versioni append-only',()=>{
 const legal=read('lib/legal-documents.ts'),action=read('app/gestionale/amministrazione-dati/statuto-privacy/actions.ts');
 assert.match(action,/await requireAdmin\(\)/);assert.match(legal,/public:false/);assert.match(legal,/upsert:false/);
 assert.match(legal,/current.version!==expected/);assert.match(legal,/validVersion\(version\)/);
 assert.match(read('app/actions.ts'),/managedLegal\(initialLegal\)/);
 assert.match(read('app/registrati/page.tsx'),/managedLegal\(initial\)/);
});
