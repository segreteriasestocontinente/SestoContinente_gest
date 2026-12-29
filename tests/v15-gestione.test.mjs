import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
const sql=read('supabase/migrations/20261117210000_iscrizioni_rimozioni_ordinamento.sql');
const generic=read('app/gestionale/moduli/[modulo]/page.tsx');
const detail=read('app/gestionale/corsi/[id]/page.tsx');
test('Iscrizioni: richiesta distinta dalla conferma, assegnazione staff con riserva e conferma verificata',()=>{
 assert.match(sql,/a\.stato='attiva'/);assert.match(sql,/t\.adesione_id=a\.id AND t\.stato='attiva'/);assert.match(sql,/t\.scade_il >= \(now\(\) AT TIME ZONE 'Europe\/Rome'\)::date/);const patch=read('supabase/migrations/20261128190043_area_personale_iscrizioni_brevetti.sql');assert.match(patch,/new\.stato='in_attesa' and not exists/);assert.match(patch,/a\.stato in \('attiva','da_perfezionare'\)/);assert.match(patch,/new\.stato='iscritto' and not exists\(select 1 from public\.gest_soci_iscrivibili/);assert.match(patch,/s\.stagione_id=v_stagione/);
 const assign=read('supabase/migrations/20261215140000_flusso_iscrizioni.sql');
 assert.ok(detail.includes('action={assignCourseLearner}'));
 assert.ok(detail.includes('!currentIds.has(p.id)&&!assignedIds.has(p.id)&&p.id!==ed.direttore_id'));
 assert.ok(assign.includes("values(v_id,p_edizione,v_persona,'in_attesa',clock_timestamp(),p_note)"));
 assert.ok(assign.includes("i.stato in ('in_attesa','iscritto') then return i.id"));
 const staff=read('app/gestionale/corsi/actions.ts');
 assert.ok(staff.includes("if(stato!=='iscritto'&&stato!=='in_attesa')"));
 assert.ok(staff.includes("form.get('requisiti_specifici_verificati')!=='on'"));
 assert.ok(staff.includes("rpc('iscrivi_ordinaria_verificata'"));
 assert.ok(staff.includes("motivo.length<5||motivo.length>500"));
 assert.match(generic,/EligibleEnrollmentSelect/);assert.match(read('app/area-personale/corsi/page.tsx'),/eligibleFor\(e\.stagione_id,e\.id\)/);
});
test('Rimozioni: RPC autorizzata e whitelist; FK incluse quelle a cascata; una sola riga',()=>{
 const action=read('app/module-actions.ts');assert.match(sql,/auth\.uid\(\) IS NULL OR NOT coalesce\(public\.is_staff\(\),false\)/);assert.match(sql,/p_tabella NOT IN \(/);assert.match(sql,/c\.contype='f' AND c\.confrelid=target/);assert.match(sql,/FOR UPDATE/);assert.match(sql,/affected<>1/);assert.match(sql,/pagamento_id IS NOT NULL/);assert.match(sql,/p_tabella='richieste'.*stato='approvata'/);assert.match(sql,/REVOKE ALL ON FUNCTION public\.rimuovi_record_gestionale.*FROM PUBLIC, anon/);assert.match(action,/form\.get\('conferma'\)!=='on'/);assert.match(action,/mod\?\.appendOnly/);assert.match(generic,/<RemoveRecord moduleKey=\{moduleKey\}/);
});
test('Elenco anagrafiche e adesioni e schede collegate: Rimuovi, con conferma',()=>{
 const component=read('components/RemoveRecord.tsx');assert.match(component,/<ConfirmDialog/);assert.match(component,/name="conferma" required/);assert.doesNotMatch(read('app/gestionale/soci/page.tsx'),/<RemoveRecord/);assert.match(read('app/gestionale/soci/[id]/page.tsx'),/adesioni.*edit=/);assert.match(read('app/gestionale/soci/[id]/page.tsx'),/moduleKey="anagrafiche"/);assert.doesNotMatch(read('app/gestionale/richieste/page.tsx'),/<RemoveRecord/);assert.match(read('app/gestionale/richieste/[id]/page.tsx'),/moduleKey="richieste"/);
});
test('Ordinamento prima della paginazione e viste RLS invoker',()=>{
 assert.match(sql,/gest_elenco_adesioni WITH \(security_invoker=true\)/);assert.match(sql,/gest_elenco_tesseramenti WITH \(security_invoker=true\)/);assert.match(sql,/gest_elenco_addebiti_corsi WITH \(security_invoker=true\)/);assert.match(generic,/query=query\.order\(selectedSort\?\?primary[\s\S]*query\.order\(personSorted\|\|medical\?'sort_nome':'nome'[\s\S]*query\.order\('id'[\s\S]*\.range\(/);assert.match(read('app/gestionale/incassi/page.tsx'),/order\('sort_cognome'\)\.order\('sort_nome'\)/);assert.match(read('app/gestionale/richieste/page.tsx'),/order\('cognome'\)\.order\('nome'\)/);
});

test('CdA: rimozione logica con conservazione documentale, nessun file cancellato; bozze rimosse non modificabili',()=>{
 assert.match(sql,/p_tabella='cda_verbali' THEN[\s\S]*UPDATE public\.cda_verbali SET rimosso_il=now\(\)[\s\S]*stato='bozza' AND rimosso_il IS NULL/);assert.match(sql,/OLD\.rimosso_il IS NOT NULL THEN RAISE EXCEPTION/);assert.match(read('app/organi-sociali/page.tsx'),/\.is\('rimosso_il',null\)/);assert.match(read('app/organi-sociali/archivio/page.tsx'),/Bozze rimosse/);
});
test('Ruoli: revoca amministrativa con protezione amministratore e quorum; nessuna cancellazione di account',()=>{
 assert.match(sql,/public\.rimuovi_ruolo_gestionale/);assert.match(sql,/p_utente=auth\.uid\(\) OR \(SELECT count\(\*\) FROM public\.ruoli_utente WHERE ruolo='amministratore'\)<=1/);assert.match(sql,/v\.stato='in_approvazione'/);assert.doesNotMatch(sql,/DELETE FROM auth\.users/i);assert.match(read('app/gestionale/utenti/[id]/page.tsx'),/action=\{removeRole\}/);
});
