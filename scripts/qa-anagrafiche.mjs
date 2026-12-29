// Regressione seriale su server di collaudo locale, nessun accesso a servizi ospitati.
import assert from 'node:assert/strict';
import {chromium,webkit,expect} from '@playwright/test';
const env=process.env,baseURL='http://127.0.0.1:3314';
assert.equal(env.NEXT_PUBLIC_SUPABASE_URL,'http://127.0.0.1:54321');
assert.equal(env.QA_ISOLATED_ENV,'true');
assert.equal(env.SESTO_TEST_MODE,'true');
assert.ok(env.QA_PASSWORD);
const engine=env.QA_ENGINE==='webkit'?webkit:chromium;
const browser=await engine.launch({executablePath:engine===chromium?env.QA_CHROMIUM:env.QA_WEBKIT});
const context=await browser.newContext({baseURL,viewport:{width:1280,height:840}});
const page=await context.newPage();
page.setDefaultTimeout(7500);
const input=name=>page.locator('input[name="'+name+'"]');
const button=name=>page.getByRole('button',{name,exact:true});
const errors=[];
page.on('pageerror',err=>errors.push(err.name));
page.on('response',r=>{if(r.status()>=400)console.log('HTTP',r.status(),new URL(r.url()).pathname.replace(/[0-9a-f-]{36}/g,'[id]'));});
const login=async role=>{
 await page.goto('/accedi');
 await input('email').first().fill(role+'@sestocontinente.test');
 await input('password').fill(env.QA_PASSWORD);
 await button('Accedi').click();
 await page.waitForURL(u=>!['/accedi','/smista'].includes(u.pathname));
};
const profile=async()=>{await page.goto('/area-personale/profilo');await expect(button('Salva modifiche')).toBeVisible();};
const checkWidth=async()=>{
 const sizes=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);
 assert.ok(sizes[0]<=sizes[1],String(sizes));
};
const leave=()=>page.getByRole('link',{name:'← Area personale',exact:true}).click();
const alert=()=>page.getByRole('dialog',{name:'Modifiche non salvate'});
const pass=(id)=>console.log('PASS',id);
const logout=async()=>{
 await button('Esci dal gestionale').first().click();
 await page.waitForURL(u=>['/','/accedi'].includes(u.pathname));
};
async function excel(){
 const {default:xl}=await import('exceljs/dist/exceljs.js');
 const {default:fs}=await import('node:fs');
 await login('amministratore');await page.goto('/gestionale/importazione');
 const get=async what=>{
  const [dl]=await Promise.all([page.waitForEvent('download'),page.getByText('Modello '+what+' Excel',{exact:true}).click()]);
  const book=new xl.Workbook();await book.xlsx.load(fs.readFileSync(await dl.path()));assert.equal(book.worksheets.length,1);const h=book.worksheets[0].getRow(1).values.slice(1);
  assert.equal(h[0],'codice_fiscale');assert.equal(h.length,what==='soci'?11:4);
  console.log('PASS download',dl.suggestedFilename(),fs.statSync(await dl.path()).size,h.length);return book;
 }
 await get('corsi');const book=await get('soci');
 const sheet=book.worksheets[0];
 sheet.addRow(['rsscrl80a01d612z','carlo','rossi','1980-01-01','firenze','fi','italia','mo','italia','Mixed.Case@example.test','000000000']);
 sheet.addRow(['rssmra80a01d612y','mario','rossi','1980-01-01','fi','fi','italia','xx','italia','','']);
 sheet.addRow(['rssntn80a01z110v','antonio','rossi','1980-01-01','roma','rm','italia','bo','italia','','']);
 await input('file').setInputFiles({name:'qa.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(await book.xlsx.writeBuffer())});
 await button('Carica e visualizza anteprima').click();await page.waitForURL(u=>u.searchParams.has('batch'));
 const row=name=>page.locator('tr').filter({hasText:name});
 await expect(row('ROSSI CARLO')).toContainText('Valida');
 await expect(row('ROSSI MARIO')).toContainText('Provincia di residenza non valida');
 await expect(row('ROSSI MARIO')).toContainText('Comune non valido');
 await expect(row('ROSSI ANTONIO')).toContainText('CF incoerente con il luogo di nascita');
 await button('Conferma importazione definitiva').click();
 await expect(button('Importa definitivamente')).toBeDisabled();
 pass('QA-12 e QA-24 modelli Excel e quarantena');
}
async function member(){
 await login('socio');await profile();await checkWidth();
 await expect(input('provincia_residenza')).toBeVisible();pass('T04');
 await expect(input('ente_appartenenza_id')).toHaveCount(0);pass('T14 profilo');
 const key=String(Date.now()).slice(-6);
 const street=input('indirizzo'),town=input('comune'),prov=input('provincia_residenza');
 const was=await street.inputValue();
 await street.fill('');await street.pressSequentially("via dell'unità");
 await expect(street).toHaveValue("VIA DELL'UNITÀ");pass('T01 T03 T15');
 if(engine===chromium){
  await context.grantPermissions(['clipboard-write','clipboard-read'],{origin:baseURL});
  await page.evaluate(()=>navigator.clipboard.writeText('via  città - prova'));
  await street.selectText();await street.press('Control+v');
  await expect(street).toHaveValue('VIA CITTÀ - PROVA');pass('T02');
 }
 await street.fill(was);
 await leave();await page.waitForURL(u=>u.pathname==='/area-personale');pass('T24');
 await profile();
 await town.fill('fire');
 await button('FIRENZE (FI)').click();await expect(prov).toHaveValue('FI');pass('T05');
 await town.fill('bologna');await expect(prov).toHaveValue('BO');pass('T06');
 await prov.fill('xx');await button('Salva modifiche').click();
 await expect(prov).toHaveAttribute('aria-invalid','true');await expect(prov).toBeFocused();
 await expect(town).toHaveValue('BOLOGNA');pass('T07 T22');
 await prov.fill('fi');await leave();await button('Salva ed esci').click();
 await expect(prov).toBeFocused();await expect(prov).toHaveValue('FI');pass('T10');
 await prov.fill('bo');await street.fill('via qa '+key);
 await input('emergenza_nome').fill("d'angelo qa "+key);
 await input('emergenza_telefono').fill('0000000000');
 await button('Salva recapiti').click();
 await expect(alert()).toHaveCount(0);
 await expect(page.getByText('Modifiche salvate correttamente.',{exact:true}).first()).toBeVisible();
 await expect(input('emergenza_nome')).toHaveValue("D'ANGELO QA "+key);pass('T16 singola sezione');
 await input('emergenza_telefono').fill('');
 await button('Salva modifiche').click();await expect(input('emergenza_telefono')).toBeFocused();
 await input('emergenza_telefono').fill('0000000000');
 await input('civico').fill('12/a');
 await button('Salva modifiche').click();
 await expect(page.locator('.sc-profile-actions [role=status]')).toHaveText('Modifiche salvate correttamente.');
 pass('T16 più sezioni');
 await leave();await page.waitForURL(u=>u.pathname==='/area-personale');pass('T23');
 await profile();await page.reload();await expect(street).toHaveValue('VIA QA '+key);await expect(input('civico')).toHaveValue('12/A');
 await expect(input('emergenza_nome')).toHaveValue("D'ANGELO QA "+key);pass('T17');
 await page.setViewportSize({width:390,height:844});await checkWidth();pass('T32 larghezza smartphone');
 await street.fill('via temporanea');await leave();await expect(alert()).toBeVisible();await checkWidth();
 await button('Continua a modificare').click();await expect(street).toHaveValue('VIA TEMPORANEA');pass('T20');
 await leave();await button('Esci senza salvare').click();await page.waitForURL(u=>u.pathname==='/area-personale');
 await profile();await expect(street).toHaveValue('VIA QA '+key);pass('T21');
 await street.fill('via uscita '+key);await leave();await button('Salva ed esci').click();
 await page.waitForURL(u=>u.pathname==='/area-personale');await profile();await expect(street).toHaveValue('VIA USCITA '+key);pass('T19');
 await page.setViewportSize({width:1280,height:840});await logout();await login('socio');await profile();
 await expect(street).toHaveValue('VIA USCITA '+key);pass('T18');
}
async function staff(role){
 await login(role);
 assert.match(env.QA_PERSON,/^[0-9a-f-]{36}$/);
 const path='/gestionale/soci/'+env.QA_PERSON+'?tab=anagrafica';
 await page.goto(path+'&modifica=1');
 await expect(input('indirizzo')).toBeVisible();
 if(role==='segreteria'){
  await expect(input('indirizzo')).toHaveValue(/^VIA USCITA /);
  await expect(input('provincia_residenza')).toHaveValue('BO');pass('T31');
 }
 await expect(input('data_nascita')).toHaveValue('');
 const value=role.toUpperCase()+Date.now().toString().slice(-3);
 await input('civico').fill(value.toLowerCase());
 await button('Salva modifiche').click();
 await page.waitForURL(u=>u.searchParams.get('msg')==='salvato');
 await page.goto(path+'&modifica=1');
 await expect(input('civico')).toHaveValue(value);
 pass(role==='segreteria'?'T25 T29':'T26');
 await page.goto('/gestionale/moduli/tesseramenti');
 await expect(page.getByRole('heading',{name:/Tesseramenti/i}).first()).toBeVisible();
 await expect(page.locator('.notice.error')).toHaveCount(0);pass('T33 apertura registro');
}
async function registration(minor,variant){
 const abroad=variant==='abroad',omocode=variant==='omocode';
 const firstName=abroad?'antonio':omocode?'andrea':'mario';
 await page.goto('/registrati');
 await expect(page.getByText(/pratica simulata/i)).toBeVisible();
 await expect(input('ente_appartenenza_id')).toHaveCount(0);
 await page.setViewportSize({width:390,height:844});await checkWidth();pass('T32 larghezza smartphone');
 const email='qa'+Date.now()+'@example.test';
 for(const [k,v] of Object.entries({email,password:env.QA_PASSWORD,confirm:env.QA_PASSWORD,nome:firstName,cognome:'rossi',data_nascita:minor?'2016-01-01':'1980-01-01',luogo_nascita:'firenze',indirizzo:'via qa',civico:'9/b',cap:'50100',comune:'firenze',telefono:'00000000'}))await input(k).fill(v);
 await expect(input('provincia_nascita')).toHaveValue('FI');
 await expect(input('provincia_residenza')).toHaveValue('FI');
 await expect(input('email')).toHaveValue(email);
 await page.locator('[name=sesso_cf]').selectOption('M');
 if(minor){
  await input('nome_tutore').fill("anna maria");await input('cognome_tutore').fill("d'andrea");
  await page.locator('[name=parentela_tutore]').selectOption('Madre');
  await expect(input('cognome_tutore')).toHaveValue("D'ANDREA");
 }else if(abroad){
  await input('stato_nascita').fill('francia');
  await input('luogo_nascita').fill('parigi');
  await expect(input('provincia_nascita')).toHaveValue('');
  await input('codice_fiscale').fill('rssntn80a01z110v');
 }else if(omocode){
  await input('codice_fiscale').fill('rssndr80a01d61ne');
 }else{
  await input('codice_fiscale').fill('rssmra80a01d612z');
  await expect(input('codice_fiscale')).toHaveAttribute('aria-invalid','true');pass('T11');
  await input('codice_fiscale').fill('rssmra80a01d612y');
  await expect(input('codice_fiscale')).toHaveAttribute('aria-invalid','false');
 }
 await input('flag_statuto').check();await input('flag_privacy').check();
 const confirm=async()=>{await button('Controlla e verifica email').click();await button('Crea account e verifica email').click();};
 if(!minor&&!abroad&&!omocode){
  await input('luogo_nascita').fill('fi');await input('provincia_nascita').fill('fi');
  await confirm();await expect(page.locator('#sc-application-feedback')).toContainText('Comune non valido');pass('T09');
  await input('luogo_nascita').fill('firenze');await expect(input('provincia_nascita')).toHaveValue('FI');
 }
 await confirm();await page.waitForURL(u=>u.pathname==='/richiesta/nuova');
 await expect(input('civico')).toHaveValue('9/B');await expect(input('provincia_residenza')).toHaveValue('FI');
 await expect(input('nome')).toHaveValue(firstName.toUpperCase());
 pass(abroad?'T12 registrazione':omocode?'T13 registrazione':minor?'T30 registrazione':'T08 T14 T27 registrazione con email autoconfermata in locale');
 await button('Controlla e invia').click();await button('Conferma e invia alla segreteria').click();
 await page.waitForURL(u=>u.pathname==='/richiesta/stato');
 await expect(page.getByText(/VIA QA.*9\/B.*50100.*FIRENZE.*FI.*ITALIA/)).toBeVisible();
 pass(abroad?'T12 domanda':omocode?'T13 domanda':minor?'T30 domanda':'T28');
}
async function fiscalMatrix(){
 const place=input('luogo_nascita'),province=input('provincia_nascita'),cf=input('codice_fiscale');
 const verify=async code=>{
  await place.fill('');await place.pressSequentially('firenze');await expect(place).toHaveValue('FIRENZE');
  await expect(province).toHaveValue('FI');
  for(const candidate of [code.toLowerCase(),code]){
   await cf.fill('');await cf.pressSequentially(candidate);
   await expect(cf).toHaveValue(code);await expect(cf).not.toHaveAttribute('aria-invalid','true');
  }
  if(engine===chromium){
   await context.grantPermissions(['clipboard-write','clipboard-read'],{origin:baseURL});
   await page.evaluate(v=>navigator.clipboard.writeText(v),code.toLowerCase());
   await cf.selectText();await cf.press('Control+v');await expect(cf).toHaveValue(code);
  }
  await place.fill('fire');await button('FIRENZE (FI)').click();
  await expect(place).toHaveValue('FIRENZE');await expect(province).toHaveValue('FI');
  await expect(cf).toHaveValue(code);
 };
 const code='RSSMRN80A01D612L';
 await page.goto('/registrati');await expect(page.getByText(/pratica simulata/i)).toBeVisible();
 for(const [k,v] of Object.entries({email:'qa'+Date.now()+'@example.test',password:env.QA_PASSWORD,confirm:env.QA_PASSWORD,nome:'marino',cognome:'rossi',data_nascita:'1980-01-01',indirizzo:'via qa',civico:'9/b',cap:'40121',comune:'bologna',telefono:'00000000'}))await input(k).fill(v);
 await page.locator('[name=sesso_cf]').selectOption('M');
 await input('flag_statuto').check();await input('flag_privacy').check();
 const submit=async registration=>{
  await button(registration?'Controlla e verifica email':'Controlla e invia').click();
  await button(registration?'Crea account e verifica email':'Conferma e invia alla segreteria').click();
 };
 for(const registration of [true,false]){
  await verify(code);await expect(input('provincia_residenza')).toHaveValue('BO');
  await place.fill('Roma');await expect(province).toHaveValue('RM');await expect(cf).toHaveValue(code);
  await submit(registration);await expect(page.locator('#sc-application-feedback')).toContainText(/non coincide|incoerente|non corrisponde/i);
  await place.fill('firenze');await expect(province).toHaveValue('FI');await expect(input('provincia_residenza')).toHaveValue('BO');
  await submit(registration);
  await page.waitForURL(u=>u.pathname===(registration?'/richiesta/nuova':'/richiesta/stato'));
  pass('QA-22 '+(registration?'registrazione':'adesione')+' FIRENZE FI / BO e cambio RM');
 }
 await logout();await login('socio');await profile();
 const original=await cf.inputValue();assert.equal(original,'CLLBRN80A01D612I');
 await verify(original);await expect(input('provincia_residenza')).toHaveValue('BO');
 await place.fill('Roma');await expect(province).toHaveValue('RM');
 await button('Salva modifiche').click();await expect(cf).toBeFocused();
 await place.fill('firenze');await expect(province).toHaveValue('FI');
 await input('civico').fill('7/t');await button('Salva modifiche').click();
 await expect(page.locator('.sc-profile-actions [role=status]')).toHaveText('Modifiche salvate correttamente.');
 await page.reload();await expect(cf).toHaveValue(original);await expect(place).toHaveValue('FIRENZE');
 await expect(input('provincia_residenza')).toHaveValue('BO');await expect(input('civico')).toHaveValue('7/T');
 pass('QA-22 profilo preesistente BO, FI e modifica del luogo');
}
async function extra(){
 await login('socio');await profile();
 const address=input('indirizzo');
 await input('data_nascita').fill('1980-01-01');
 await input('stato_nascita').fill('italia');await input('luogo_nascita').fill('firenze');
 await expect(input('provincia_nascita')).toHaveValue('FI');
 await page.locator('[name=sesso_cf]').selectOption('M');
 await input('codice_fiscale').fill('rssmra80a01d612y');
 await address.fill('via verifica');
 await button('Salva modifiche').click();
 await expect(input('codice_fiscale')).toBeFocused();await expect(address).toHaveValue('VIA VERIFICA');pass('T22 CF incoerente e recapiti conservati');
 await input('codice_fiscale').fill('cllbrn80a01d612i');
 await button('Salva modifiche').click();
 await expect(page.locator('.sc-profile-actions [role=status]')).toHaveText('Modifiche salvate correttamente.');
 await page.reload();await expect(input('codice_fiscale')).toHaveValue('CLLBRN80A01D612I');
 await expect(input('indirizzo')).toHaveValue('VIA VERIFICA');
 await expect(button('Aggiorna rettifica')).toBeVisible();pass('T15 T16 rettifica soggetta ad approvazione');
}
async function visual(){
 await login('socio');await profile();
 for(const width of [1280,390,320]){
  await page.setViewportSize({width,height:844});await input('cap').scrollIntoViewIfNeeded();
  await input('cap').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await checkWidth();
  if(env.QA_SHOTS)await page.screenshot({path:env.QA_SHOTS+'/profile-'+width+'.png'});
  const rect=await button('Salva modifiche').boundingBox();
  assert.ok(rect&&rect.y>=0&&rect.y+rect.height<844,JSON.stringify(rect));
  pass('T32 '+width);
 }
 await input('comune').fill('castro');await expect(button('CASTRO (BG)')).toBeVisible();await button('CASTRO (LE)').click();
 await expect(input('provincia_residenza')).toHaveValue('LE');pass('T05 omonimia');
 await leave();await expect(alert()).toBeVisible();
 if(env.QA_SHOTS)await page.screenshot({path:env.QA_SHOTS+'/dialog.png'});
 await button('Continua a modificare').click();
}
async function back(){
 await login('socio');await page.goto('/area-personale');
 await page.getByRole('link',{name:'Profilo',exact:true}).first().click();
 await expect(button('Salva modifiche')).toBeVisible();
 await input('indirizzo').fill('via indietro');
 page.on('dialog',async d=>{console.log('Native',d.type());await d.dismiss();});
 await page.goBack({waitUntil:'commit',timeout:3000}).catch(()=>{});
 await expect(alert()).toBeVisible();
 await button('Continua a modificare').click();await expect(input('indirizzo')).toHaveValue('VIA INDIETRO');pass('Indietro');
}
try{
 const mode=process.argv[2];
 if(mode==='member')await member();
 else if(mode==='excel')await excel();
 else if(mode==='fiscal')await fiscalMatrix();
 else if(mode==='extra')await extra();
 else if(mode==='visual')await visual();
 else if(mode==='back')await back();
 else if(['segreteria','amministratore'].includes(mode))await staff(mode);
 else if(['adult','minor','abroad','omocode'].includes(mode))await registration(mode==='minor',mode);
 else throw Error('Seleziona un profilo di collaudo');
 assert.deepEqual(errors,[]);
}catch(e){
 console.error('FAIL',new URL(page.url()).pathname.replace(/[0-9a-f-]{36}/g,'[id]'),e.name,e.message.split('\n')[0].replaceAll(env.QA_PASSWORD,'[redacted]').slice(0,170),e.stack?.split('\n').filter(l=>l.includes('qa-anagrafiche.mjs')).at(0));
 console.error((await page.locator('[role=alert],.notice.error,h1').allTextContents()).map(s=>s.slice(0,125)).slice(-6),errors);
 process.exitCode=1;
}finally{await browser.close();}
