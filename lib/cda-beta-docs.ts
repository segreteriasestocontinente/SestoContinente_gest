import {readFileSync} from 'node:fs';
import {join} from 'node:path';
const logo=()=>readFileSync(join(process.cwd(),'public','brand','sestocontinente-mark.png'));
import {createHash} from 'node:crypto';
import {deflateRawSync} from 'node:zlib';
import {PDFDocument,StandardFonts,rgb,type PDFFont,type PDFPage} from 'pdf-lib';

type Row=Record<string,unknown>;
export type RenderMeta={kind:'bozza'|'versione'|'copia';version?:number;sourceHash?:string;originalHash?:string;redacted?:boolean;reason?:string;rendererHash?:string};
type Outcome={name:string;date:string;outcome:string;votes:string;details:string;anagrafica?:string};
type Model={minimal?:boolean;refined?:boolean;official?:boolean;agenda?:boolean;title:string;number:string;date:string;period:string;place:string;mode:string;open:string;close:string;groups:string[];chair:string;secretary:string;rows:Outcome[];summary:string;notes:string[];marker:string};
export const hash=(b:Buffer|string)=>createHash('sha256').update(b).digest('hex');
export const MODEL_VERSION='cda-v14-beta-renderer-1';
export const MODEL_HASH=hash(MODEL_VERSION);
export const OFFICIAL_MODEL_HASH=hash('cda-v14-err003-renderer-2');
export const GUIDED_MODEL_HASH=hash('cda-v14-guided-renderer-4');
export const REFINED_MODEL_HASH=hash('cda-v14-err003-renderer-3');
export function modelHash(source:unknown,reserved?:unknown):string{
 const schema=obj(source).schema;
 const permitted=schema==='cda-v14-doc-source-1'?[MODEL_HASH]:schema==='cda-v14-doc-source-2'?[GUIDED_MODEL_HASH,REFINED_MODEL_HASH,OFFICIAL_MODEL_HASH]:[];
 if(!permitted.length||reserved!==undefined&&(typeof reserved!=='string'||!permitted.includes(reserved)))throw new Error('Modello documentale incompatibile');
 return reserved===undefined?permitted[0]:reserved as string;
}
const count=(n:number,singular:string,plural:string)=>n+' '+(n===1?singular:plural);
function obj(v:unknown):Row{if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('Fonte CdA non valida');return v as Row}
function arr(v:unknown):Row[]{if(!Array.isArray(v))throw new Error('Lista CdA non valida');return v.map(obj)}
function txt(v:unknown,optional=false):string{if(optional&&(v==null||v===''))return '';if(typeof v!=='string'||!v.trim()||/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(v))throw new Error('Testo CdA non valido');return v.trim()}
function day(v:unknown):string{const s=txt(v);if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s)throw new Error('Data CdA non valida');return s.split('-').reverse().join('/')}
function num(v:unknown):number{if(typeof v!=='number'||!Number.isInteger(v)||v<0)throw new Error('Conteggio CdA non valido');return v}
function time(v:unknown):string{return typeof v==='string'&&/^\d{2}:\d{2}/.test(v)?v.slice(0,5):'non registrata'}
const validHash=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);

export function buildCdaModel(source:unknown,meta:RenderMeta):Model{
 const f=obj(source),official=f.schema==='cda-v14-doc-source-2';if(!official&&f.schema!=='cda-v14-doc-source-1')throw new Error('Schema fonte CdA non valido');
 const renderer=modelHash(source,meta.rendererHash),minimal=renderer===GUIDED_MODEL_HASH,refined=minimal||renderer===REFINED_MODEL_HASH;
 const s=obj(f.seduta),ds=arr(f.deliberazioni);
 if(s.stato!=='conclusa'||!ds.length)throw new Error('Seduta non conclusa');
 if(meta.kind!=='bozza'&&(!validHash(meta.sourceHash)||!Number.isInteger(meta.version)||Number(meta.version)<1))throw new Error('Versione non valida');
 if(meta.kind==='copia'&&(!meta.redacted||!validHash(meta.originalHash)||!txt(meta.reason)))throw new Error('Copia oscurata non valida');
 const date=day(s.data_seduta),rows:Outcome[]=[],groups:string[]=[],seen=new Set<string>(),chairs=new Set<string>(),secretaries=new Set<string>();let admitted=0,rejected=0,postponed=0,unanimous=true;
 const names=(a:Row[])=>a.length?a.map(p=>txt(p.nominativo_snapshot)).join(', '):'nessuno';
 for(const [i,d] of ds.entries()){
  if(d.data!==s.data_seduta||obj(d.regole).codice!=='STATUTO-2024-04-16')throw new Error('Regole o data incoerenti');
  const ps=arr(d.presenze),active=ps.filter(p=>p.diritto_voto===true),present=active.filter(p=>p.presenza==='presente');
  if(new Set(active.map(p=>txt(p.persona_id))).size!==active.length||active.length!==num(d.in_carica)||present.length!==num(d.presenti)||present.length<=active.length/2)throw new Error('Quorum incoerente');
  const chair=ps.filter(p=>p.presiede===true&&p.presenza==='presente'&&p.diritto_voto===true),secretary=ps.filter(p=>p.verbalizza===true&&p.presenza==='presente');
  if(chair.length!==1||secretary.length!==1)throw new Error('Cariche della seduta non verificate');
  chairs.add(txt(chair[0].nominativo_snapshot));secretaries.add(txt(secretary[0].nominativo_snapshot));
  if(official)groups.push('Deliberazione '+(i+1)+': '+present.length+' presenti su '+active.length+' in carica (maggioranza raggiunta). Presenti: '+names(present)+'. Assenti giustificati: '+names(active.filter(p=>p.presenza==='assente_giustificato'))+'. Altri assenti: '+names(active.filter(p=>p.presenza==='assente'))+'. Altri presenti: '+names(ps.filter(p=>p.diritto_voto!==true&&p.presenza==='presente'))+'.');
  else groups.push('Votazione '+(i+1)+': '+present.length+' presenti su '+active.length+' in carica. Presenti: '+names(present)+'. Assenti: '+names(active.filter(p=>p.presenza!=='presente'))+'. Altri presenti: '+names(ps.filter(p=>p.diritto_voto!==true&&p.presenza==='presente'))+'.');
  if(official&&d.registrazione!=null&&meta.kind!=='copia'){const registration=obj(d.registrazione);groups.push('Registrazione '+(registration.modo==='seduta_gia_avvenuta'?'di seduta già avvenuta':'in seduta')+' · riferimento documentale: '+txt(registration.atto_ref)+'.');}
  const esiti=arr(d.esiti);if(!esiti.length)throw new Error('Delibera senza esiti');
  for(const e of esiti){
   const id=txt(e.id);if(seen.has(id))throw new Error('Esito duplicato');seen.add(id);
   const v=obj(e.voti),values=Object.values(v),counts=['favorevole','contrario','astenuto'].map(k=>values.filter(x=>x===k).length);
   if(values.length!==present.length||!present.every(p=>Object.hasOwn(v,txt(p.persona_id)))||counts.reduce((a,b)=>a+b,0)!==present.length||counts[0]<=present.length/2||counts.some((n,k)=>n!==num([e.favorevoli,e.contrari,e.astenuti][k])))throw new Error('Voti incoerenti');
   const outcome=txt(e.esito);if(!['ammessa','respinta','rinviata'].includes(outcome))throw new Error('Esito non valido');
   const presented=day(e.presentata_il);if(String(e.presentata_il)>String(d.data))throw new Error('Presentazione successiva alla delibera');
   if(outcome==='ammessa'){admitted++;if(e.efficacia!==d.data||!e.qualifica_id)throw new Error('Efficacia incoerente')}
   else{if(e.efficacia!=null||e.qualifica_id!=null)throw new Error('Efficacia non applicabile');if(outcome==='respinta')rejected++;else postponed++}
   if(counts[0]!==present.length||outcome!=='ammessa')unanimous=false;
   const motive=txt(e.motivazione,outcome!=='respinta');
   // The restricted copy omits the identity of rejected/postponed applicants and every private motivation.
   const redacted=meta.kind==='copia';
   const a=official&&e.anagrafica!=null?obj(e.anagrafica):null;
   const anagrafica=official&&!minimal?(redacted?'Dati anagrafici omessi':a?('Nascita: '+(txt(a.luogo_nascita,true)||'non registrato')+' · '+(a.data_nascita?day(a.data_nascita):'non registrata')+'; C.F.: '+(txt(a.codice_fiscale,true)||'non registrato')+'; Residenza: '+([txt(a.indirizzo,true),txt(a.civico,true),txt(a.cap,true),txt(a.comune,true),txt(a.provincia_residenza,true),txt(a.stato_residenza,true)].filter(Boolean).join(', ')||'non registrata')):'Dati storici non acquisiti alla delibera'):undefined;
   rows.push({anagrafica,name:redacted&&outcome!=='ammessa'?'Nominativo omesso':txt(e.nome),date:official&&redacted&&outcome!=='ammessa'?'Omissis':presented,outcome:outcome==='ammessa'?'Ammessa':outcome==='respinta'?'Respinta':'Rinviata',votes:'Votazione '+(i+1)+' · F '+counts[0]+', C '+counts[1]+', A '+counts[2],details:(e.efficacia?'Efficacia '+day(e.efficacia)+'. ':'')+(motive?(redacted?'Motivazione riservata (omissis).':'Motivazione: '+motive):'')});
  }
 }
 if(chairs.size!==1||secretaries.size!==1)throw new Error('Cariche variate durante la seduta');
 const marker=meta.kind==='bozza'?'BOZZA NON CONFERMATA':meta.kind==='copia'?'COPIA PER CONSULTAZIONE · OMISSIS':'VERSIONE DOCUMENTALE '+meta.version;
 const notes=['Artt. 8 e 18 dello statuto del 16/04/2024. Le ammissioni hanno effetto dalla data della deliberazione. I rigetti sono motivati; resta il diritto di ricorso all’Assemblea.','F: favorevoli alla proposta; C: contrari; A: astenuti.'];
 if(official){notes.unshift('Artt. 7, 8, 18, 19 lett. e e 21 dello Statuto: esame e deliberazione delle domande, presenze e verbalizzazione.');if(admitted)notes.push('Per gli ammessi: obbligo di versamento della quota associativa annuale se non già corrisposta (artt. 8 e 10); annotazione nel Libro degli Associati e conferma agli interessati (artt. 8, 21 e 24).');}
 if(refined){notes.splice(1,0,'Requisiti degli artt. 7 e 8: la verifica della condotta morale, civile e sportiva e dell’accettazione integrale dello Statuto e dei regolamenti FIPSAS non è attestata dai soli dati di questo verbale. Fa fede la documentazione effettiva della seduta.');notes.push('Varie ed eventuali: nessun punto ulteriore documentato in questa fonte. Lettura e approvazione del verbale: non attestate dalla sola generazione; valgono le conferme effettivamente registrate.');}
 if(meta.kind==='bozza')notes.push('Anteprima non confermata e non pubblicata.');
 else notes.push('La conferma elettronica interna è registrata separatamente nel gestionale e riferita alle impronte della versione.','Fonte SHA-256: '+meta.sourceHash);
 if(meta.kind==='copia')notes.push('Oscuramenti motivati: '+txt(meta.reason),'Originale SHA-256: '+meta.originalHash);
 return {minimal,refined,official,title:'VERBALE DEL CONSIGLIO DIRETTIVO',number:s.numero_progressivo!=null&&s.anno!=null?String(s.numero_progressivo)+'/'+String(s.anno):'provvisorio',date,period:s.periodo_dal&&s.periodo_al?day(s.periodo_dal)+' – '+day(s.periodo_al):'non registrato',place:txt(s.luogo,true)||'non registrato',mode:txt(s.modalita),open:time(s.ora_apertura),close:time(s.ora_chiusura),groups,chair:[...chairs][0],secretary:[...secretaries][0],rows,summary:'Esiti: '+(refined?[count(admitted,'ammessa','ammesse'),count(rejected,'respinta','respinte'),count(postponed,'rinviata','rinviate')].join(', ')+'.':admitted+' ammesse, '+rejected+' respinte, '+postponed+' rinviate.')+(official&&unanimous&&admitted?' Ammissione deliberata all’unanimità.':''),notes,marker};
}
const navy=rgb(.063,.176,.243),teal=rgb(.031,.498,.514),ink=rgb(.13,.239,.298),grey=rgb(.85,.89,.91),white=rgb(1,1,1);
function wrap(s:string,width:number,font:PDFFont,size:number):string[]{
 const out:string[]=[];let line='';
 for(const word of s.replace(/\s+/g,' ').trim().split(' ')){
  if(!word)continue;const candidate=line?line+' '+word:word;
  if(font.widthOfTextAtSize(candidate,size)<=width){line=candidate;continue}
  if(line){out.push(line);line=''}
  for(const ch of word){if(line&&font.widthOfTextAtSize(line+ch,size)>width){out.push(line);line=ch}else line+=ch}
 }
 if(line)out.push(line);return out.length?out:[''];
}
export async function renderCdaPdf(m:Model):Promise<Buffer>{
 const doc=await PDFDocument.create({updateMetadata:false}),normal=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
 const W=595.28,H=841.89,L=44,R=W-44,B=R-L;let y=0;let page!:PDFPage;
 const put=(s:string,x:number,top:number,size=10,b=false,color=ink)=>page.drawText(s,{x,y:H-top,size,font:b?bold:normal,color});
 const line=(top:number)=>page.drawLine({start:{x:L,y:H-top},end:{x:R,y:H-top},color:grey,thickness:.8});
 const mark=m.minimal?await doc.embedPng(logo()):null;
 const start=()=>{page=doc.addPage([W,H]);page.drawRectangle({x:L,y:H-37,width:B,height:3,color:teal});if(mark)page.drawImage(mark,{x:R-64,y:H-72,width:64,height:28});if(m.refined){put('ASSOCIAZIONE SPORTIVA DILETTANTISTICA SUBACQUEA SESTO CONTINENTE',L,51,10,true,navy);put('Sede legale: Via Giacomo Balla n. 4 – 42124 Reggio Emilia (RE)',L,65,9);put(m.marker,L,79,9,true,teal);line(89);y=105}else{put('A.S.D. SUBACQUEA SESTO CONTINENTE',L,57,14,true,navy);put(m.marker,L,75,9,true,teal);line(87);y=107}};
 const ensure=(h:number)=>{if(y+h>779)start()};
 const para=(s:string,size=10,b=false,color=ink)=>{for(const t of wrap(s,B,b?bold:normal,size)){ensure(size+6);put(t,L,y,size,b,color);y+=size+4}y+=5};
 const heading=(s:string)=>{ensure(30);para(s,12,true,teal)};
 start();if(m.official&&!m.refined){para('ASSOCIAZIONE SPORTIVA DILETTANTISTICA SUBACQUEA SESTO CONTINENTE',10,true,navy);para('Sede legale: Via Giacomo Balla n. 4 – 42124 Reggio Emilia (RE)',9);}if(m.refined){para(m.title+' N. '+m.number+' DEL '+m.date,13,true,navy)}else{para(m.title,16,true,navy);para('N. '+m.number+' del '+m.date,11,true)}para('Periodo: '+m.period);para('Apertura: '+m.open+' · Modalità: '+m.mode+' · Luogo: '+m.place);
 heading('1. Costituzione della seduta');for(const g of m.groups)para(g,9);para('Presiede: '+m.chair+' · Verbalizza: '+m.secretary);
 heading('2. Ordine del giorno');para(m.official?'Esame e delibera sulle domande di ammissione di nuovi associati (artt. 7, 8 e 19 lett. e dello Statuto).':'Esame delle domande di ammissione.');
 heading(m.agenda?'3. Domande proposte per l’ordine del giorno':'3. Deliberazioni sulle domande');
 const widths=m.official?[25,112,228,76,66.28]:[25,130,220,72,60.28],heads=m.official?['N.','Nome e cognome','Dati anagrafici / voti','Data richiesta','Esito']:['N.','Nome e cognome','Voti / efficacia / motivazione','Domanda','Esito'];
 const tableHead=()=>{if(m.refined){const labels=['N.','Nome e cognome',m.minimal?(m.agenda?'Stagione':'Voti e motivazione'):'Dati anagrafici / voti','Data richiesta ammissione','Esito'],ls=labels.map((v,k)=>wrap(v,widths[k]-10,bold,8)),height=8+10*Math.max(...ls.map(x=>x.length));ensure(height+12);page.drawRectangle({x:L,y:H-y-height,width:B,height,color:navy});let x=L;for(const [k,col] of ls.entries()){for(const [j,t] of col.entries())put(t,x+5,y+10+j*10,8,true,white);x+=widths[k]}y+=height}else{ensure(33);page.drawRectangle({x:L,y:H-y-22,width:B,height:22,color:navy});let x=L;for(const [i,h] of heads.entries()){put(h,x+5,y+14,8,true,white);x+=widths[i]}y+=22}};
 tableHead();
 for(const [i,r] of m.rows.entries()){
  const vals=[String(i+1),r.name,(m.official&&!m.minimal?(r.anagrafica??'')+' · ':'')+r.votes+' '+r.details,r.date,r.outcome],ls=vals.map((v,k)=>wrap(v,widths[k]-10,k===1?bold:normal,8.5));const n=Math.max(...ls.map(x=>x.length));const h=n*11+8;
  if(h>650)throw new Error('Motivazione troppo lunga per una riga documentale');
  if(y+h>760){start();tableHead()}
  if(i%2===0)page.drawRectangle({x:L,y:H-y-h,width:B,height:h,color:rgb(.95,.97,.98)});
  let x=L;for(const [k,col] of ls.entries()){for(const [j,t] of col.entries())put(t,x+5,y+11+j*11,8.5,k===1,k===4?teal:ink);x+=widths[k]}y+=h;
 }
 y+=18;heading(m.agenda?'4. Nessuna delibera registrata':'4. Deliberazione e adempimenti');para(m.summary,10,true);for(const n of m.notes)para(n,9);
 if(m.minimal&&!m.agenda)ensure(170);heading('5. Chiusura');para('Ora di chiusura: '+m.close);
 if(m.official&&!m.agenda){ensure(100);put('Il Segretario',L,y,10,true);put('Il Presidente',L+B/2,y,10,true);y+=16;const sg=wrap(m.secretary,B/2-20,normal,9),pr=wrap(m.chair,B/2-20,normal,9);for(const [i,t] of sg.entries())put(t,L,y+i*12,9);for(const [i,t] of pr.entries())put(t,L+B/2,y+i*12,9);y+=12*Math.max(sg.length,pr.length)+18;page.drawLine({start:{x:L,y:H-y},end:{x:L+B/2-20,y:H-y},color:grey,thickness:.8});page.drawLine({start:{x:L+B/2,y:H-y},end:{x:R,y:H-y},color:grey,thickness:.8});y+=17;para('Spazi di sottoscrizione; la conferma elettronica interna, se acquisita, è registrata separatamente.',8);}
 const pages=doc.getPages();for(const [i,p] of pages.entries()){page=p;line(797);put('Libro dei verbali · Pagina '+(i+1)+' di '+pages.length,L,812,8)}
 return Buffer.from(await doc.save());
}

const esc=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
const p=(s:string,style='Normal')=>'<w:p><w:pPr><w:pStyle w:val="'+style+'"/></w:pPr><w:r><w:t xml:space="preserve">'+esc(s)+'</w:t></w:r></w:p>';
function crc32(b:Buffer){let c=0xffffffff;for(const x of b){c^=x;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}return(c^0xffffffff)>>>0}
function zip(files:Record<string,string|Buffer>):Buffer{
 const locals:Buffer[]=[],centers:Buffer[]=[];let offset=0,centerLength=0;
 for(const [filename,content] of Object.entries(files)){
  const name=Buffer.from(filename),data=Buffer.from(content),compressed=deflateRawSync(data),crc=crc32(data);
  const a=Buffer.alloc(30);a.writeUInt32LE(0x04034b50,0);a.writeUInt16LE(20,4);a.writeUInt16LE(0x800,6);a.writeUInt16LE(8,8);a.writeUInt16LE(0x21,12);a.writeUInt32LE(crc,14);a.writeUInt32LE(compressed.length,18);a.writeUInt32LE(data.length,22);a.writeUInt16LE(name.length,26);
  const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(0x800,8);c.writeUInt16LE(8,10);c.writeUInt16LE(0x21,14);c.writeUInt32LE(crc,16);c.writeUInt32LE(compressed.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(name.length,28);c.writeUInt32LE(offset,42);
  locals.push(a,name,compressed);centers.push(c,name);offset+=a.length+name.length+compressed.length;centerLength+=c.length+name.length;
 }
 const e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(Object.keys(files).length,8);e.writeUInt16LE(Object.keys(files).length,10);e.writeUInt32LE(centerLength,12);e.writeUInt32LE(offset,16);return Buffer.concat([...locals,...centers,e]);
}
export function renderCdaDocx(m:Model):Buffer{
 const ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main',widths=m.official?[480,2100,4330,1500,1160]:[480,2470,4140,1330,1150];
 const cell=(s:string,i:number,header=false)=>'<w:tc><w:tcPr><w:tcW w:w="'+widths[i]+'" w:type="dxa"/>'+(header?'<w:shd w:fill="102D3E"/>':'')+'</w:tcPr>'+p(s,header?'TableHeader':'TableText')+'</w:tc>';
 const row=(v:string[],head=false)=>'<w:tr><w:trPr><w:cantSplit/>'+(head?'<w:tblHeader/>':'')+'</w:trPr>'+v.map((s,i)=>cell(s,i,head)).join('')+'</w:tr>';
 const table='<w:tbl><w:tblPr><w:tblW w:w="9570" w:type="dxa"/><w:tblBorders><w:bottom w:val="single" w:sz="4" w:color="D4E1E5"/><w:insideH w:val="single" w:sz="4" w:color="D4E1E5"/></w:tblBorders></w:tblPr><w:tblGrid>'+widths.map(w=>'<w:gridCol w:w="'+w+'"/>').join('')+'</w:tblGrid>'+row(m.refined?['N.','Nome e cognome',m.minimal?(m.agenda?'Stagione':'Voti e motivazione'):'Dati anagrafici / voti','Data richiesta ammissione','Esito']:m.official?['N.','Nome e cognome','Dati anagrafici / voti','Data richiesta','Esito']:['N.','Nome e cognome','Voti / efficacia / motivazione','Domanda','Esito'],true)+m.rows.map((r,i)=>row([String(i+1),r.name,(m.official&&!m.minimal?(r.anagrafica??'')+' · ':'')+r.votes+' '+r.details,r.date,r.outcome])).join('')+'</w:tbl>';
 const signatures=m.official&&!m.agenda?'<w:tbl><w:tblPr><w:tblW w:w="9570" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4785"/><w:gridCol w:w="4785"/></w:tblGrid><w:tr>'+(m.minimal?'<w:trPr><w:cantSplit/></w:trPr>':'')+[['Il Segretario',m.secretary],['Il Presidente',m.chair]].map(([role,person])=>'<w:tc><w:tcPr><w:tcW w:w="4785" w:type="dxa"/></w:tcPr>'+p(role,'Heading2')+p(person)+p('______________________________')+'</w:tc>').join('')+'</w:tr></w:tbl>'+p('Spazi di sottoscrizione; la conferma elettronica interna, se acquisita, è registrata separatamente.'):'';
 const image=m.minimal?'<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="914400" cy="406400"/><wp:docPr id="1" name="Sesto Continente"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="Logo"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="406400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>':'';
 const content=image+(m.refined?p('ASSOCIAZIONE SPORTIVA DILETTANTISTICA SUBACQUEA SESTO CONTINENTE','Heading1')+p('Sede legale: Via Giacomo Balla n. 4 – 42124 Reggio Emilia (RE)'):p('A.S.D. SUBACQUEA SESTO CONTINENTE','Heading1')+(m.official?p('ASSOCIAZIONE SPORTIVA DILETTANTISTICA SUBACQUEA SESTO CONTINENTE')+p('Sede legale: Via Giacomo Balla n. 4 – 42124 Reggio Emilia (RE)'):''))+p(m.marker,'Heading2')+(m.refined?p(m.title+' N. '+m.number+' DEL '+m.date,'Title'):p(m.title,'Title')+p('N. '+m.number+' del '+m.date))+p('Periodo: '+m.period)+p('Apertura: '+m.open+' · Modalità: '+m.mode+' · Luogo: '+m.place)+p('1. Costituzione della seduta','Heading2')+m.groups.map(g=>p(g)).join('')+p('Presiede: '+m.chair+' · Verbalizza: '+m.secretary)+p('2. Ordine del giorno','Heading2')+p(m.official?'Esame e delibera sulle domande di ammissione di nuovi associati (artt. 7, 8 e 19 lett. e dello Statuto).':'Esame delle domande di ammissione.')+p(m.agenda?'3. Domande proposte per l’ordine del giorno':'3. Deliberazioni sulle domande','Heading2')+table+p(m.agenda?'4. Nessuna delibera registrata':'4. Deliberazione e adempimenti','Heading2')+p(m.summary)+m.notes.map(n=>p(n)).join('')+p('5. Chiusura','Heading2')+p('Ora di chiusura: '+m.close)+signatures;
 const style=(id:string,size:number,color:string,bold=false)=>'<w:style w:type="paragraph" w:styleId="'+id+'"><w:name w:val="'+id+'"/><w:pPr><w:spacing w:after="100"/></w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="'+color+'"/><w:sz w:val="'+size+'"/>'+(bold?'<w:b/>':'')+'</w:rPr></w:style>';
 return zip({
  ...(m.minimal?{'word/media/logo.png':logo()}:{}),
  '[Content_Types].xml':'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+(m.minimal?'<Default Extension="png" ContentType="image/png"/>':'')+'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
  '_rels/.rels':'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  'word/_rels/document.xml.rels':'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'+(m.minimal?'<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>':'')+'</Relationships>',
  'word/styles.xml':'<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="'+ns+'">'+style('Normal',21,'213D4C')+style('Title',34,'102D3E',true)+style('Heading1',27,'102D3E',true)+style('Heading2',24,'087F83',true)+style('TableHeader',17,'FFFFFF',true)+style('TableText',17,'213D4C')+'</w:styles>',
  'word/document.xml':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="'+ns+'"><w:body>'+content+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1050" w:right="1168" w:bottom="1050" w:left="1168"/></w:sectPr></w:body></w:document>'
 });
}
export async function renderCdaPair(source:unknown,meta:RenderMeta){const model=buildCdaModel(source,meta);return {pdf:await renderCdaPdf(model),docx:renderCdaDocx(model)}}

// A preparation is intentionally not a deliberative source, not a document
// version and not accepted by the confirmation/publication workflow.
export function buildAgendaModel(source:unknown):Model{
 const f=obj(source);if(f.schema!=='cda-v14-agenda-source-1')throw new Error('Fonte agenda non valida');
 const s=obj(f.seduta),items=arr(f.domande);
 if(!['preparazione','convocata','in_corso'].includes(String(s.stato))||!items.length||items.length>100)throw new Error('Agenda non disponibile');
 const rows=items.map(e=>({name:txt(e.nome),date:day(e.presentata_il),outcome:'Da deliberare',votes:'',details:txt(e.stagione)}));
 return {minimal:true,refined:true,official:true,agenda:true,title:'PROPOSTA DI VERBALE – AMMISSIONE ASSOCIATI',number:'non assegnato',date:day(s.data_seduta),period:s.periodo_dal&&s.periodo_al?day(s.periodo_dal)+' – '+day(s.periodo_al):'non registrato',place:txt(s.luogo,true)||'da definire',mode:txt(s.modalita),open:'da registrare',close:'da registrare',groups:['Quorum e presenze effettive da registrare.'],chair:'da registrare',secretary:'da registrare',rows,summary:'Domande proposte: '+rows.length+'. Nessuna ammissione deliberata o registrata da questo documento.',notes:['BOZZA PREPARATORIA RISERVATA ALLA SEGRETERIA. Non costituisce delibera, conferma o sottoscrizione.'],marker:'BOZZA PREPARATORIA – NON DELIBERATA'};
}
