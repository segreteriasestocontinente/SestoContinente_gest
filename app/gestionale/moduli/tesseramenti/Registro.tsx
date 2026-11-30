'use client';
import {useState,useRef,useEffect,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import Link from 'next/link';
import {Button,ButtonLink,StatusBadge,Alert} from '@/components/ui/Primitives';
import {DataTable} from '@/components/ui/DataTable';
import {Drawer} from '@/components/ui/Drawer';
import {markFormSaved,requestDiscard} from '@/lib/dirty-navigation';
import {statoTessera,tesseraLabel,tesseraTone} from '@/lib/tesseramenti-validita';
import {registra,modifica,leggiStorico,salvaEnte} from './actions';
import {categoria,registrabile,nominativo,scadenzaSuggerita,csvCell,stessaTessera,type RegistroInput,type Adesione,type Tessera,type Ente,type Stagione,type Revisione} from './types';
const fmt=(s:string|null|undefined)=>s?s.slice(0,10).split('-').reverse().join('/'):'—';
const statuses:Record<string,string>={mancante:'Da tesserare',valida:'Valide',in_scadenza:'In scadenza',scaduta:'Scadute',verifica:'Da verificare',altro:'Adesioni non attive'};
type Work={mode:'single'|'batch'|'sequence'|'edit'|'renew';ids:string[];card?:Tessera};
function History({a}: {a:Adesione}){
 const [result,setResult]=useState<{righe:Revisione[];error?:string}|null>(null);
 useEffect(()=>{let active=true;leggiStorico(a.id).then(r=>{if(active)setResult(r.ok?{righe:r.righe}:{righe:[],error:r.error});}).catch(()=>{if(active)setResult({righe:[],error:'Storico non verificabile.'});});return()=>{active=false;};},[a.id]);
 return <div className="stack"><h3>{nominativo(a)}</h3><Link prefetch={false} href={'/gestionale/soci/'+a.persona_id+'?tab=tesseramenti'}>Apri scheda socio e altre stagioni</Link>
 <h3>Tessere attuali</h3>{a.tesseramenti.length?a.tesseramenti.map(t=><article className="sc-card" key={t.id}><strong>{t.ente} · {t.numero_tessera??'Numero non acquisito'}</strong><p>Emissione {fmt(t.emessa_il)} · Scadenza {fmt(t.scade_il)}</p><p>{t.note||'Nessuna nota'}</p></article>):<p>Nessuna tessera registrata.</p>}
 <h3>Storico delle modifiche</h3>{!result?<p role="status">Caricamento…</p>:result.error?<Alert tone="danger">{result.error}</Alert>:result.righe.length?result.righe.map(h=><article key={h.id} className="sc-card"><strong>{h.tipo==='rinnovo'?'Rinnovo':h.tipo==='eliminazione'?'Eliminazione':'Rettifica'} · {fmt(h.registrata_il)}</strong><p>{h.dati.ente} · {h.dati.numero_tessera??'Numero non acquisito'}</p><p>Periodo precedente: {fmt(h.dati.emessa_il)} – {fmt(h.dati.scade_il)}</p><p>Stato precedente: {h.dati.stato?.replaceAll('_',' ')} · Rev. {h.revisione}</p>{h.dati.note&&<p>{h.dati.note}</p>}</article>):<p>Nessuna modifica precedente.</p>}</div>;
}
function IssuerEditor({ente,onDone}:{ente?:Ente;onDone:()=>void}){
 const [rule,setRule]=useState<Ente['regola_scadenza']>(ente?.regola_scadenza??'manuale'),[pending,setPending]=useState(false),[error,setError]=useState('');
 const busy=useRef(false);
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy.current)return;const form=e.currentTarget,f=new FormData(form);
  busy.current=true;setPending(true);setError('');
  try{const r=await salvaEnte({id:ente?.id,nome:String(f.get('nome')??''),ambito_numero:String(f.get('ambito')) as Ente['ambito_numero'],numero_obbligatorio:f.get('obbligatorio')==='on',numero_case_sensitive:f.get('case')==='on',regola_scadenza:rule,giorni_validita:rule==='giorni'?Number(f.get('giorni')):null,attivo:f.get('attivo')==='on',predefinito:f.get('default')==='on'});
   if(r.ok){markFormSaved(form);onDone();}else setError(r.error);
  }catch{setError('Salvataggio non verificato. Ricarica il registro.');}finally{busy.current=false;setPending(false);}
 }
 return <form data-dirty-form onSubmit={submit} className="stack" aria-label="Configurazione ente"><fieldset disabled={pending} className="tess-fieldset">
 <label>Denominazione ufficiale<input name="nome" required maxLength={200} defaultValue={ente?.nome}/></label>
 <label>Regola di numerazione<select name="ambito" required defaultValue={ente?.ambito_numero??''}><option value="" disabled>Seleziona la regola effettiva</option><option value="globale">Unicità globale</option><option value="stagione">Unicità per stagione</option><option value="persona">Numero riservato alla persona</option><option value="non_univoco">Non univoco (solo se previsto)</option></select></label>
 <label className="tess-check"><input name="obbligatorio" type="checkbox" defaultChecked={ente?.numero_obbligatorio??true}/>Numero obbligatorio per tessere emesse</label>
 <label className="tess-check"><input name="case" type="checkbox" defaultChecked={ente?.numero_case_sensitive??true}/>Maiuscole e minuscole significative</label>
 <label>Scadenza suggerita<select name="regola" value={rule} onChange={e=>setRule(e.target.value as Ente['regola_scadenza'])}><option value="manuale">Inserimento manuale</option><option value="fine_stagione">Fine stagione</option><option value="giorni">Durata in giorni (emissione inclusa)</option></select></label>
 {rule==='giorni'&&<label>Giorni di validità<input type="number" name="giorni" min={1} max={3660} required defaultValue={ente?.giorni_validita??undefined}/></label>}
 <label className="tess-check"><input name="attivo" type="checkbox" defaultChecked={ente?.attivo??true}/>Ente attivo</label>
 <label className="tess-check"><input name="default" type="checkbox" defaultChecked={ente?.predefinito??false}/>Ente predefinito</label>
 <p className="tess-muted">Le regole di numerazione già utilizzate non possono essere alterate. La scadenza è un suggerimento modificabile, non una conferma automatica.</p>
 <Button type="submit">{pending?'Salvataggio…':'Salva ente'}</Button></fieldset>{error&&<Alert tone="danger" announce>{error}</Alert>}</form>;
}
function Editor({work,rows,enti,season,oggi,onDone,onNext,onCancel}:{work:Work;rows:Adesione[];enti:Ente[];season:Stagione;oggi:string;onDone:()=>void;onNext:(saved:boolean)=>void;onCancel:()=>void}){
 const card=work.card,renew=work.mode==='renew',editing=Boolean(card),batch=work.mode==='batch',sequence=work.mode==='sequence';
 const available=enti.filter(e=>editing?e.id===card?.ente_id:rows.every(a=>registrabile(a,e)));
 const initial=available.find(e=>e.predefinito)??(available.length===1?available[0]:undefined);
 const [issuer,setIssuer]=useState(initial?.id??''),[issue,setIssue]=useState(renew?oggi:card?.emessa_il??oggi),[expiry,setExpiry]=useState(renew?scadenzaSuggerita(available[0],oggi,season):card?.scade_il??scadenzaSuggerita(initial,oggi,season)),[state,setState]=useState(renew?'attiva':card?.stato??'attiva'),[error,setError]=useState(''),[pending,setPending]=useState(false);
 const [detailsOpen,setDetailsOpen]=useState(!expiry||editing);
 const chosen=available.find(e=>e.id===issuer),formRef=useRef<HTMLFormElement>(null),busy=useRef(false),keys=useRef<Record<string,string>>({});
 const required=card?.numero_obbligatorio_snapshot??chosen?.numero_obbligatorio??true;
 const title=renew?'Rinnova tesseramento':editing?'Modifica tesseramento':batch?'Registrazione multipla':sequence?'Registrazione sequenziale':'Registra tesseramento';
 function changeIssuer(value:string){setIssuer(value);const suggested=scadenzaSuggerita(available.find(e=>e.id===value),issue,season);setExpiry(suggested);if(!suggested)setDetailsOpen(true);}
 function changeIssue(value:string){setIssue(value);const e=editing?available[0]:chosen;if((!editing||renew)&&e?.regola_scadenza!=='manuale')setExpiry(scadenzaSuggerita(e,value,season));}
 function cancel(next:()=>void){if(busy.current)return;requestDiscard({form:formRef.current??undefined,proceed:next});}
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(busy.current)return;const form=event.currentTarget,f=new FormData(form);
  if(!expiry||state==='attiva'&&(!issue||issue>oggi)||issue&&issue>expiry){setError('Controlla la data effettiva di emissione e la scadenza.');return;}
  if(!card&&!chosen){setError('Seleziona un ente configurato.');return;}
  const number=(a:Adesione)=>String(f.get(batch?'numero_'+a.id:'numero_tessera')??'').trim()||null;
  if(required&&state!=='da_emettere'&&rows.some(a=>!number(a))){setError('Inserisci il numero tessera per ogni socio.');return;}
  busy.current=true;setPending(true);setError('');
  try{
   const note=String(f.get('note')??'').trim()||null;
   const response=card?await modifica({id:card.id,revisione:card.revisione,adesione_id:card.adesione_id,ente:card.ente,numero:number(rows[0]),emessa:issue||null,scade:expiry,stato:state,note,rinnovo:renew}):await registra(issuer,rows.map(a=>({richiesta_id:keys.current[a.id]??(keys.current[a.id]=crypto.randomUUID()),adesione_id:a.id,numero:number(a),emessa:issue||null,scade:expiry,stato:state,note})));
   if(response.ok){markFormSaved(form);const submitter=(event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null;if(sequence&&submitter?.value==='next')onNext(true);else onDone();}
   else setError(response.error);
  }catch{setError('Salvataggio non verificato. Riprova con gli stessi dati o controlla il registro.');}
  finally{busy.current=false;setPending(false);}
 }
 return <section className="tess-editor" aria-label={title}><div className="tess-editor-heading"><div><h3>{title}</h3><p>{batch?rows.length+' soci selezionati':nominativo(rows[0])}</p></div><Button variant="secondary" onClick={()=>cancel(onCancel)} disabled={pending}>Chiudi</Button></div>
 {!editing&&rows.some(a=>a.stato==='da_perfezionare')&&<Alert tone="warning">Una o più adesioni sono da perfezionare. La registrazione della tessera non attiva l’adesione.</Alert>}
 {!editing&&!available.length?<Alert tone="warning">Nessun ente disponibile per tutti i soci selezionati. Configura un ente oppure modifica la selezione.</Alert>:<form ref={formRef} data-dirty-form onSubmit={submit} aria-busy={pending} className="stack">
 <fieldset disabled={pending} className="tess-fieldset"><input type="hidden" name="adesione_id" value={rows[0].id}/>
 {editing?<p><strong>Ente:</strong> {card?.ente} · Identità non modificabile</p>:<label>Ente<select name="ente" required value={issuer} onChange={e=>changeIssuer(e.target.value)}><option value="">Seleziona ente</option>{available.map(e=><option key={e.id} value={e.id}>{e.nome}</option>)}</select></label>}
 {batch?<div className="tess-batch">{rows.map(a=><label key={a.id}>{nominativo(a)}<input name={'numero_'+a.id} aria-label={'Numero tessera '+nominativo(a)} maxLength={200} required={required&&state!=='da_emettere'} placeholder="Numero tessera"/></label>)}</div>:<label>Numero tessera<input name="numero_tessera" maxLength={200} required={required&&state!=='da_emettere'} defaultValue={card?.numero_tessera??''} placeholder={required?'Inserisci numero':'Facoltativo'}/></label>}
 <div className="tess-date-summary"><span>Emissione: <strong>{fmt(issue)}</strong></span><span>Scadenza: <strong>{fmt(expiry)}</strong></span></div>
 <details open={detailsOpen} onToggle={e=>setDetailsOpen(e.currentTarget.open)}><summary>Date, stato e note</summary><div className="tess-date-fields">
 <label>Emissione<input name="emessa_il" type="date" required={state==='attiva'} value={issue} max={state==='attiva'?oggi:undefined} onChange={e=>changeIssue(e.target.value)}/></label>
 <label>Scadenza<input name="scade_il" type="date" required value={expiry} min={issue||undefined} onChange={e=>setExpiry(e.target.value)}/></label>
 {!renew&&<label>Stato amministrativo<select name="stato" value={state} onChange={e=>setState(e.target.value)}><option value="attiva">Attiva</option><option value="da_emettere">Da emettere</option><option value="sospesa">Sospesa</option><option value="scaduta">Scaduta</option></select></label>}
 <label>Note (facoltative)<textarea name="note" maxLength={8000} defaultValue={card?.note??''}/></label></div></details>
 {renew&&<p className="tess-muted">Il precedente periodo resta nello storico. Registra il rinnovo solo quando è effettivo.</p>}
 <div className="actions tess-actions">{sequence&&<Button type="submit" name="operazione" value="next">Salva e passa al prossimo</Button>}<Button type="submit" name="operazione" value="finish" variant={sequence?'secondary':'primary'}>{pending?'Salvataggio…':batch?'Conferma registrazione multipla':sequence?'Salva e termina':editing?'Salva modifiche':'Conferma'}</Button>{sequence&&<Button variant="secondary" onClick={()=>cancel(()=>onNext(false))}>Salta</Button>}</div>
 </fieldset>{error&&<Alert tone="danger" announce>{error}</Alert>}{pending&&<p role="status">Salvataggio in corso…</p>}</form>}
 </section>;
}
export default function Registro(props:RegistroInput){
 const {righe,enti,stagioni,stagione,oggi,admin}=props,router=useRouter();
 const [query,setQuery]=useState(props.initialQuery),[person,setPerson]=useState(props.initialPerson),[filter,setFilter]=useState(props.initialPerson||props.initialEdit?'tutti':'da_gestire'),[issuer,setIssuer]=useState(''),[page,setPage]=useState(1),[selected,setSelected]=useState<string[]>([]),[settings,setSettings]=useState(false),[issuerEdit,setIssuerEdit]=useState<string|null>(null),[notice,setNotice]=useState('');
 const initialRow=righe.find(a=>a.id===props.initialAdhesion||a.tesseramenti.some(t=>t.id===props.initialEdit))??righe.find(a=>a.persona_id===props.initialPerson);
 const initialCard=initialRow?.tesseramenti.find(t=>t.id===props.initialEdit);
 const [work,setWork]=useState<Work|null>(()=>initialRow&&initialCard?{mode:'edit',ids:[initialRow.id],card:initialCard}:initialRow&&props.initialNew?{mode:'single',ids:[initialRow.id]}:null);
 const active=enti.filter(e=>e.attivo),scope=enti.find(e=>e.id===issuer);
 const match=(a:Adesione)=>categoria(a,oggi,scope);
 const counts=Object.fromEntries(Object.keys(statuses).map(k=>[k,righe.filter(a=>match(a)===k).length]));
 const q=query.trim().toLocaleLowerCase('it');
 const filtered=righe.filter(a=>(!person||a.persona_id===person)&&(!q||[nominativo(a),a.nome+' '+a.cognome,...a.tesseramenti.flatMap(t=>[t.ente,t.numero_tessera??''])].some(s=>s.toLocaleLowerCase('it').includes(q)))&&(filter==='tutti'||filter==='da_gestire'?! (filter==='da_gestire'&&['valida','altro'].includes(match(a))):match(a)===filter));
 const pages=Math.max(1,Math.ceil(filtered.length/25)),shown=filtered.slice((Math.min(page,pages)-1)*25,Math.min(page,pages)*25);
 const canRegister=(a:Adesione)=>scope?registrabile(a,scope):active.some(e=>registrabile(a,e));
 const chosenRows=righe.filter(a=>selected.includes(a.id)&&canRegister(a));
 const workRows=work?work.ids.map(id=>righe.find(a=>a.id===id)).filter((a):a is Adesione=>Boolean(a)):[];
 function transition(fn:()=>void){if(document.querySelector('.tess-editor [aria-busy="true"]'))return;const form=document.querySelector<HTMLFormElement>('.tess-editor form[data-dirty-form], [aria-label="Impostazioni enti"] form[data-dirty-form]');requestDiscard({form:form??undefined,proceed:fn});}
 function close(){setWork(null);}
 function done(){setNotice('Operazione completata.');setWork(null);setSelected([]);router.refresh();}
 function next(saved:boolean){if(!work)return;const rest=work.ids.slice(1);setNotice(saved?'Registro aggiornato.':'Socio saltato, nessuna modifica.');setWork(rest.length?{...work,ids:rest}:null);if(saved)router.refresh();}
 function start(w:Work){transition(()=>{setNotice('');setWork(w);setSettings(false);});}
 function chooseFilter(value:string){transition(()=>{setWork(null);setFilter(value);setPage(1);setSelected([]);});}
 function exportCsv(){const lines=[['Socio','Stagione','Adesione','Ente','Numero tessera','Emissione','Scadenza','Stato'],...filtered.flatMap(a=>{const cards=scope?a.tesseramenti.filter(t=>stessaTessera(t,scope)):a.tesseramenti;return cards.length?cards.map(t=>[nominativo(a),stagione.nome,a.stato,t.ente,t.numero_tessera,t.emessa_il,t.scade_il,tesseraLabel(statoTessera(t,oggi))]):[[nominativo(a),stagione.nome,a.stato,scope?.nome??'',null,null,null,'Da tesserare']];})];const blob=new Blob(['\uFEFF'+lines.map(l=>l.map(csvCell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='tesseramenti.csv';a.click();URL.revokeObjectURL(url);}
 function renderEditor(){if(settings||!work||!workRows.length||(!work.card&&!active.length))return null;return <Editor key={work.mode+'-'+work.ids.join('-')+'-'+(work.card?.id??'')} work={work} rows={work.mode==='sequence'?workRows.slice(0,1):workRows} enti={scope&&!work.card?[scope]:enti} season={stagione} oggi={oggi} onDone={done} onNext={next} onCancel={close}/>;}
 const globalEditor=work&&(work.mode==='batch'||work.mode==='sequence'||!shown.some(a=>a.id===work.ids[0]));
 return <div className="tess-register stack">
 <div className="tess-controls"><label>Stagione<select value={stagione.id} onChange={e=>{const id=e.target.value;transition(()=>router.push('/gestionale/moduli/tesseramenti?stagione='+id));}}>{stagioni.map(s=><option key={s.id} value={s.id}>{s.nome}{s.attiva?' · Attiva':''}</option>)}</select></label><div className="actions"><Button variant="secondary" onClick={exportCsv}>Esporta CSV</Button>{admin&&<Button variant="secondary" onClick={()=>transition(()=>{setWork(null);setSettings(v=>!v);setIssuerEdit(null);})}>Impostazioni enti</Button>}</div></div>
 {notice&&<Alert tone="success" announce>{notice}</Alert>}
 {!active.length&&<Alert tone="warning" announce><p><strong>Prima di registrare una tessera, configura un ente di tesseramento.</strong> Senza un ente attivo non è possibile tesserare alcun socio.</p>{admin?<Button onClick={()=>transition(()=>{setSettings(true);setIssuerEdit(enti.length?null:'new');})}>Configura ente di tesseramento</Button>:<p>Chiedi all’amministratore di configurare un ente. La consultazione resta disponibile.</p>}</Alert>}
 {settings&&admin&&<section className="sc-card stack" aria-label="Impostazioni enti"><div className="tess-editor-heading"><h2>Enti di tesseramento</h2><Button variant="secondary" onClick={()=>transition(()=>{setSettings(false);setIssuerEdit(null);})}>Chiudi</Button></div><p>Configura soltanto le regole effettivamente comunicate dall’ente.</p><ButtonLink href="/gestionale/moduli/promemoria" variant="secondary">Regole promemoria</ButtonLink><Button onClick={()=>transition(()=>setIssuerEdit('new'))}>Nuovo ente</Button>{enti.map(e=><div key={e.id} className="tess-issuer"><div><strong>{e.nome}</strong><p>{e.attivo?'Attivo':'Disattivato'}{e.predefinito?' · Predefinito':''}</p></div><Button variant="secondary" onClick={()=>transition(()=>setIssuerEdit(e.id))}>Modifica ente</Button></div>)}{issuerEdit&&<IssuerEditor key={issuerEdit} ente={enti.find(e=>e.id===issuerEdit)} onDone={()=>{setIssuerEdit(null);setSettings(false);setNotice('Configurazione salvata. Puoi registrare i tesseramenti per gli enti attivi.');router.refresh();}}/>}</section>}
 <div className="tess-metrics" aria-label="Riepilogo tesseramenti">{['mancante','valida','in_scadenza','scaduta','verifica'].map(k=><button type="button" className={'tess-metric tess-metric-'+k} key={k} aria-pressed={filter===k} onClick={()=>chooseFilter(k)}><span>{statuses[k]}</span><strong>{counts[k]??0}</strong></button>)}</div>
 <section className="sc-card stack"><div className="tess-editor-heading"><h2>Elenco soci</h2><span className="tess-muted">{filtered.length} adesioni</span></div>
 <div className="tess-controls"><label className="tess-search">Cerca socio o numero tessera<input type="search" value={query} maxLength={80} onChange={e=>{setQuery(e.target.value);setPage(1);}} placeholder="Nome, cognome o numero"/></label><label>Ente<select value={issuer} onChange={e=>{const v=e.target.value;transition(()=>{setWork(null);setIssuer(v);setSelected([]);setPage(1);});}}><option value="">Tutti gli enti</option>{enti.map(e=><option key={e.id} value={e.id}>{e.nome}</option>)}</select></label></div>
 <div className="actions tess-filters">{['da_gestire','tutti','altro'].map(k=><Button key={k} variant={filter===k?'primary':'secondary'} aria-pressed={filter===k} onClick={()=>chooseFilter(k)}>{k==='da_gestire'?'Da gestire':k==='tutti'?'Tutti':statuses[k]}</Button>)}{person&&<Button variant="secondary" onClick={()=>transition(()=>{setPerson('');setPage(1);setWork(null);})}>Mostra tutti i soci</Button>}</div>
 <div className="tess-bulk"><span>{chosenRows.length} selezionati</span><Button variant="secondary" disabled={!chosenRows.length} onClick={()=>start({mode:'batch',ids:chosenRows.map(a=>a.id).slice(0,100)})}>Registra selezionati</Button><Button variant="secondary" disabled={!chosenRows.length&&!filtered.some(canRegister)} onClick={()=>start({mode:'sequence',ids:(chosenRows.length?chosenRows:filtered.filter(canRegister)).map(a=>a.id)})}>Registrazione sequenziale</Button><Button variant="secondary" disabled={!selected.length} onClick={()=>setSelected([])}>Deseleziona</Button></div>
 {globalEditor&&renderEditor()}
 <DataTable label="Registro tesseramenti" mobileCards><thead><tr><th scope="col">Seleziona</th><th scope="col">Socio</th><th scope="col">Adesione</th><th scope="col">Tessere e scadenze</th><th scope="col">Azioni</th></tr></thead><tbody>
 {shown.map(a=><Row key={a.id} a={a} scope={scope} oggi={oggi} chosen={selected.includes(a.id)} canRegister={canRegister(a)} onSelect={v=>setSelected(s=>v?s.length<100?[...s,a.id]:s:s.filter(id=>id!==a.id))} onRegister={()=>start({mode:'single',ids:[a.id]})} onEdit={(c,renew)=>start({mode:renew?'renew':'edit',ids:[a.id],card:c})} editor={!globalEditor&&work?.ids[0]===a.id?renderEditor():null}/>)}
 {!shown.length&&<tr><td colSpan={5}>Nessun socio corrisponde ai filtri.</td></tr>}
 </tbody></DataTable>
 <div className="tess-controls"><span>Pagina {Math.min(page,pages)} di {pages} · massimo 100 selezionati</span><div className="actions"><Button variant="secondary" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Precedente</Button><Button variant="secondary" disabled={page>=pages} onClick={()=>setPage(p=>p+1)}>Successiva</Button></div></div>
 </section></div>;
}
function Row({a,scope,oggi,chosen,canRegister,onSelect,onRegister,onEdit,editor}:{a:Adesione;scope?:Ente;oggi:string;chosen:boolean;canRegister:boolean;onSelect:(v:boolean)=>void;onRegister:()=>void;onEdit:(t:Tessera,renew:boolean)=>void;editor:React.ReactNode}){
 const cards=scope?a.tesseramenti.filter(t=>stessaTessera(t,scope)):a.tesseramenti;
 return <><tr role="row" data-testid={'tess-row-'+a.id}><td role="cell" data-label="Seleziona"><input type="checkbox" checked={chosen} disabled={!canRegister} onChange={e=>onSelect(e.target.checked)} aria-label={'Seleziona '+nominativo(a)}/></td><td role="cell" data-label="Socio"><Link prefetch={false} href={'/gestionale/soci/'+a.persona_id}>{nominativo(a)}</Link></td><td role="cell" data-label="Adesione"><StatusBadge tone={a.stato==='attiva'?'success':a.stato==='da_perfezionare'?'warning':'neutral'}>{a.stato.replaceAll('_',' ')}</StatusBadge></td><td role="cell" data-label="Tessere e scadenze">{cards.length?cards.map(t=><div key={t.id} className="tess-card-summary"><strong>{t.ente} · {t.numero_tessera??'Senza numero'}</strong><span>Scade {fmt(t.scade_il)}</span><StatusBadge tone={tesseraTone(statoTessera(t,oggi))}>{tesseraLabel(statoTessera(t,oggi))}</StatusBadge></div>):<StatusBadge tone="warning">Da tesserare</StatusBadge>}</td><td role="cell" data-label="Azioni"><div className="tess-row-actions">{canRegister&&<Button onClick={onRegister}>Registra</Button>}{cards.map(t=>{const s=statoTessera(t,oggi);return <div key={t.id} className="tess-card-actions"><Button variant="secondary" onClick={()=>onEdit(t,false)}>{s==='da_emettere'?'Completa':s==='sospesa'||s==='non_verificabile'?'Verifica':'Modifica'}{cards.length>1?' · '+t.ente:''}</Button>{['valida','in_scadenza','scaduta'].includes(s)&&<Button variant="secondary" onClick={()=>onEdit(t,true)}>Rinnova{cards.length>1?' · '+t.ente:''}</Button>}</div>;})}<Drawer title="Tessere e storico" trigger="Storico"><History a={a}/></Drawer></div></td></tr>{editor&&<tr role="row" className="tess-editor-row"><td role="cell" colSpan={5} data-label="">{editor}</td></tr>}</>;
}
