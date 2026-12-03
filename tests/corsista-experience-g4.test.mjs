import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('G4 preserves production CdA entry and cron rules alongside G3 preferences and privacy',()=>{
 const home=read('app/area-personale/page.tsx'),cron=read('app/api/cron/promemoria/route.ts');
 assert.match(home,/CDA_V14_BETA==='1'\?<ButtonLink href="\/area-personale\/cda-v14"/);
 assert.match(cron,/rpc\('genera_avvisi_cda_beta'\)/);
 for(const type of ['sollecito_certificato','riserva_corso','cda_rigetto','cda_morosita','cda_mandato','cda_assenze'])assert.ok(cron.includes(".neq('tipo','"+type+"')"));
 assert.match(cron,/automaticEmailAllowed\(u.user_metadata,n.creata_il\)/);
 assert.match(cron,/subject:externalNotificationSubject,body:externalNotificationBody/);
 assert.match(cron,/cdaNotices,cdaNoticeError/);
 assert.equal(JSON.parse(read('vercel.json')).git.deploymentEnabled,false);
});
