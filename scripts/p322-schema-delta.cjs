// Local-only per-migration catalog evidence. No personal data, no hosted connection.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{Client}=require('pg');
const url=process.env.QA_DB_URL,phase=process.argv[2],dir='artifacts/p322-schema-delta';
assert.ok(process.env.QA_ISOLATED_ENV==='true'&&process.env.MEMBER_QA_LOCAL_ONLY==='1'&&url&&['localhost','127.0.0.1'].includes(new URL(url).hostname),'isolated catalog only');
const order=['baseline','recovery','operational','tess','final'];
assert.ok(order.includes(phase));
const rules={
 recovery:{
  functions:['riprendi_certificato_p321','registra_certificato_personale','annulla_upload_documento','proteggi_file_medico','proteggi_prestito_p321','proteggi_intestatario_quota_p321','valida_tessera_p321','genera_promemoria_tessere'],
  tables:['public.gest_soci_iscrivibili'],
  exact:{policies:['public.documenti.documenti_prenotazione_medica_p321','public.documenti.documenti_upd'],indexes:['public.lezioni.lezioni_identita_attiva_p321','public.tesseramenti.tesseramenti_ente_normalizzato_p321'],triggers:['public.tesseramenti.valida_tessera_p321','public.assegnazioni_attrezzature.proteggi_prestito_p321','public.quote_associative.proteggi_intestatario_quota_p321']},
  required:[['functions','public.registra_certificato_personale('],['policies','public.documenti.documenti_prenotazione_medica_p321'],['indexes','public.lezioni.lezioni_identita_attiva_p321']]
 },
 tess:{
  functions:['proteggi_tesseramento_p321','storico_tesseramento_p321','aggiorna_tesseramento_p321','genera_promemoria_tessere','blocco_tess_p321','proteggi_ente_tess_p321','proteggi_adesione_tess_p321','serializza_iscrizione_tess_p321','rimuovi_record_gestionale','registra_tesseramenti_p321','rinnova_tesseramento_p321','admin_piano_eliminazione_0016','admin_avvia_eliminazione_account','serializza_scrittura_tess_p321'],
  tables:['public.tesseramenti','public.tesseramenti_revisioni','public.enti_tesseramento_p321','public.tesseramenti_richieste_p321','public.gest_elenco_tesseramenti','public.gest_soci_iscrivibili'],
  exact:{triggers:['public.adesioni.proteggi_adesione_tess_p321','public.adesioni.aaa_tess_statement_lock','public.iscrizioni_corsi.aaa_serializza_iscrizione_tess_p321','public.iscrizioni_corsi.aaa_tess_statement_lock']},
  required:[['relations','public.enti_tesseramento_p321'],['relations','public.tesseramenti_revisioni'],['relations','public.tesseramenti_richieste_p321'],['functions','public.registra_tesseramenti_p321('],['triggers','public.iscrizioni_corsi.aaa_tess_statement_lock']]
 },
 operational:{
  functions:['valida_riga_storica_p322','blocca_righe_importazione_p322','valida_nuova_iscrizione_guidata','conferma_importazione','proteggi_notifica_p322','collega_account_uuid_p322','valida_legame_tutore_p322','conferma_caricamento_cda_p322'],
  tables:['public.cda_caricamenti_p322'],
  exact:{triggers:['public.importazioni_righe.blocca_righe_importazione_p322','public.notifiche.proteggi_notifica_p322','public.relazioni_tutori.valida_legame_tutore_p322']},
  required:[['relations','public.cda_caricamenti_p322'],['functions','public.conferma_importazione('],['functions','public.valida_nuova_iscrizione_guidata('],['triggers','public.notifiche.proteggi_notifica_p322']]
 },
 final:{functions:[],tables:[],exact:{},required:[]}
};
function permitted(rule,kind,key,action){
 if(action==='removed')return phase==='tess'&&((kind==='column_acl'&&key.startsWith('public.tesseramenti.'))||(['functions','function_acl'].includes(kind)&&key.startsWith('public.valida_tessera_p321('))||(kind==='indexes'&&key==='public.tesseramenti.tesseramenti_ente_normalizzato_p321')||(kind==='triggers'&&key==='public.tesseramenti.valida_tessera_p321'));
 if(kind==='functions'||kind==='function_acl')return rule.functions.some(n=>key.startsWith('public.'+n+'(')||key.startsWith('sesto_internal.'+n+'('));
 if((rule.exact?.[kind]||[]).includes(key))return true;
 return ['relations','columns','constraints','indexes','triggers','policies','relation_acl','column_acl','sequence_acl'].includes(kind)&&(rule.tables||[]).some(t=>key===t||key.startsWith(t+'.')||key.startsWith(t+':'));
}
(async()=>{const db=new Client({connectionString:url});await db.connect();try{
 const rows=(await db.query(fs.readFileSync('scripts/rc-schema-fingerprint.sql','utf8'))).rows;
 assert.ok(rows.length>100,'nonempty catalog');
 const current={};for(const r of rows){const g=current[r.kind]??={};assert.ok(!Object.hasOwn(g,r.key),'duplicate catalog identity '+r.kind+' '+r.key);g[r.key]=r.fingerprint;}
 fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,phase+'.json'),JSON.stringify(current,null,2)+'\n');
 const report={phase,objects:rows.length,added:[],removed:[],changed:[],unexpected:[],missingExpected:[]};
 if(phase!=='baseline'){
  const previous=JSON.parse(fs.readFileSync(path.join(dir,order[order.indexOf(phase)-1]+'.json'),'utf8')),rule=rules[phase];
  for(const kind of new Set([...Object.keys(previous),...Object.keys(current)])){
   const a=previous[kind]||{},b=current[kind]||{};
   for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
    const action=!(key in a)?'added':!(key in b)?'removed':a[key]!==b[key]?'changed':null;
    if(!action)continue;
    const item={kind,key,before:a[key]??null,after:b[key]??null};report[action].push(item);
    if(!permitted(rule,kind,key,action))report.unexpected.push({action,...item});
   }
  }
  for(const [kind,key] of rule.required)if(![...report.added,...report.changed].some(r=>r.kind===kind&&(key.endsWith('(')?r.key.startsWith(key):r.key===key)))report.missingExpected.push({kind,key});
 }
 fs.writeFileSync(path.join(dir,phase+'-delta.json'),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify({phase,objects:report.objects,added:report.added.length,changed:report.changed.length,removed:report.removed.length,unexpected:report.unexpected,missingExpected:report.missingExpected}));
 assert.equal(report.unexpected.length,0,'unexpected catalog modifications');assert.equal(report.missingExpected.length,0,'missing expected catalog modifications');
}finally{await db.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
