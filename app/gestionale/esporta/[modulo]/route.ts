import {movementFilter} from '@/lib/finance-ui';
import {UUID_RE} from '@/lib/course-tools';
import {requireStaff} from '@/lib/security';
import {modules,isModuleKey,type Module} from '@/lib/modules';
import {moduleUi,cleanSearch} from '@/lib/module-ui';
import {dateFilter,searchTerms} from '@/lib/secretariat';
import {romeDay,shiftDay,dayBounds} from '@/lib/calendar-tools';
import {validLevel} from '@/lib/course-ui';
import {statiCertificato} from '@/lib/certificati';
import {tutteLePagine} from '@/lib/pagine';
import {localSearchTerms,matchesLocalSearch} from '@/lib/search-match';
const escapeCSV=(input:unknown):string=>{
 const raw=String(input??'');
 // Le celle che iniziano con formule sono neutralizzate per Excel/Calc.
 // Neutralizza anche formule precedute da spazi o caratteri di controllo.
 const safe=/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(raw)?`'${raw}`:raw;
 return `"${safe.replaceAll('"','""')}"`;
};
export async function GET(_request:Request,{params}:{params:Promise<{modulo:string}>}){
 const {modulo}=await params;
 if(!isModuleKey(modulo))return new Response('Modulo inesistente',{status:404});
 const module:Module=modules[modulo];
 const {supabase,user}=await requireStaff();
 if(module.adminOnly){
  const {data}=await supabase.from('ruoli_utente').select('ruolo').eq('utente_id',user.id).eq('ruolo','amministratore').maybeSingle();
  if(!data)return new Response('Non autorizzato',{status:403});
 }
 const columns=['id',...module.fields.map(x=>x.name),...(modulo==='contabilita'?['pagamento_id']:[])];
 const params0=new URL(_request.url).searchParams,filter=movementFilter(Object.fromEntries(params0)),edit=params0.get('edit')??'';
 const filtered=params0.get('ambito')==='filtrato'&&modulo!=='contabilita';
 const person=params0.get('persona')??'',season=params0.get('stagione')??'',edition=params0.get('edizione')??'',pool=params0.get('piscina')??'',lane=params0.get('corsia_id')??'',lesson=params0.get('lezione')??'';
 const rawQ=params0.get('q')??'',dal=dateFilter(params0.get('dal')??undefined),al=dateFilter(params0.get('al')??undefined),stato=params0.get('stato')??'';
 const medical=modulo==='certificati',today=romeDay(new Date().toISOString());
 const dateColumn=modulo==='attrezzature'?'prossima_revisione':['certificati','tesseramenti','brevetti'].includes(modulo)?'scade_il':null;
 const fieldKeys=new Set(module.fields.map(f=>f.name));
 const [filterName,filterValue]=(params0.get('filtro_modulo')??'').split(':',2);
 const selectedFilter=module.fields.find(f=>f.type==='select'&&f.name===filterName&&f.options?.includes(filterValue)&&(!medical||f.name!=='esito_verifica'));
 const level=modulo==='corsi'?validLevel(params0.get('livello')??undefined):null;
 if(filtered&&([person,season,edition,pool,lane,lesson,edit].some(x=>x&&!UUID_RE.test(x))||(dal&&al&&dal>al)||(params0.get('filtro_modulo')&&!selectedFilter)))return new Response('Filtri non validi',{status:400});
 let adhesionIds:string[]=[];
 if(filtered&&person&&modulo==='tesseramenti'){
  const ids=await tutteLePagine((da,a)=>supabase.from('adesioni').select('id').eq('persona_id',person).order('id').range(da,a));
  if(ids.error)return new Response('Ambito socio non verificabile',{status:500});
  adhesionIds=(ids.data??[]).map(x=>x.id);
 }
 if(modulo==='contabilita'&&filter.dal&&filter.al&&filter.dal>filter.al)return new Response('Intervallo non valido',{status:400});
 // Paginazione ordinata, senza taglio silenzioso a 5.000 righe.
 // Il limite esplicito evita timeout/memoria e segnala quando serve un export dedicato.
 const PAGE_SIZE=500;const MAX_ROWS=50000;
 const lines:string[]=[columns.map(k=>escapeCSV(modulo==='edizioni'&&k==='direttore_id'?'istruttore_responsabile_id':k)).join(';')];
 for(let offset=0;;offset+=PAGE_SIZE){
  const peopleSorted=['adesioni','iscrizioni_corsi','assegnazioni_istruttori','qualifiche_istruttori','brevetti_allievi','certificati_medici','presenze','assegnazioni_attrezzature','quote_associative','tesseramenti','addebiti_corsi','pagamenti'].includes(module.table);
  const sorted=filtered&&module.table==='pagamenti'?false:peopleSorted;
  const fields=sorted||medical?['sort_cognome','sort_nome']:moduleUi[modulo].fields;
  const terms=filtered&&!edit?localSearchTerms(sorted||medical||modulo==='anagrafiche'?searchTerms(rawQ).join(' '):cleanSearch(rawQ)):[];
  const selection=[...new Set([...columns,...(terms.length?fields:[])])].join(',')+(filtered&&modulo==='prenotazioni'&&pool?',corsie!inner(piscina_id)':'');
  let query=supabase.from(medical?'stato_certificati':sorted?`gest_elenco_${module.table}`:module.table).select(selection);
  if(filtered){
   if(edit)query=query.eq('id',edit);
   else{
    if(person&&fieldKeys.has('persona_id'))query=query.eq('persona_id',person);
    if(person&&modulo==='tesseramenti')query=adhesionIds.length?query.in('adesione_id',adhesionIds):query.eq('id','00000000-0000-0000-0000-000000000000');
    if(season&&fieldKeys.has('stagione_id'))query=query.eq('stagione_id',season);
    if(edition&&fieldKeys.has('edizione_id'))query=query.eq('edizione_id',edition);
    if(pool&&['corsie','prenotazioni','calendario'].includes(modulo))query=query.eq(modulo==='prenotazioni'?'corsie.piscina_id':'piscina_id',pool);
    if(lane&&modulo==='prenotazioni')query=query.eq('corsia_id',lane);
    if(lesson&&modulo==='prenotazioni')query=query.eq('lezione_id',lesson);
    if(modulo==='prenotazioni'&&dal)query=query.gt('fine',dayBounds(dal).from);
    if(modulo==='prenotazioni'&&al)query=query.lt('inizio',dayBounds(al).to);
    if(medical&&stato&&Object.hasOwn(statiCertificato,stato))query=query.eq('stato_certificato',stato==='in_scadenza'?'valido':stato);
    if(medical&&stato==='in_scadenza')query=query.gte('scade_il',today).lte('scade_il',shiftDay(today,30));
    if(medical&&stato==='valido')query=query.gt('scade_il',shiftDay(today,30));
    if(dateColumn&&dal)query=query.gte(dateColumn,dal);
    if(dateColumn&&al)query=query.lte(dateColumn,al);
    if(level!==null)query=query.eq('livello',level);
    if(selectedFilter)query=query.eq(selectedFilter.name,filterValue);
   }
  }
  if(modulo==='contabilita'){if(UUID_RE.test(edit))query=query.eq('id',edit);else{if(filter.dal)query=query.gte('data_movimento',filter.dal);if(filter.al)query=query.lte('data_movimento',filter.al);if(filter.tipo)query=query.eq('tipo',filter.tipo);if(filter.categoria)query=query.eq('categoria',filter.categoria);if(filter.metodo)query=query.eq('metodo',filter.metodo);if(filter.origine==='manuale')query=query.is('pagamento_id',null);if(filter.origine==='automatico')query=query.not('pagamento_id','is',null);}}
  if(sorted||module.table==='persone')query=query.order(sorted?'sort_cognome':'cognome',{nullsFirst:false}).order(sorted?'sort_nome':'nome');
  const {data,error}=await query.order('id',{ascending:true}).range(offset,offset+PAGE_SIZE-1);
  if(error)return new Response('Errore lettura',{status:500});
  if(offset+(data?.length??0)>MAX_ROWS)return new Response('Esportazione troppo grande: supera 50.000 righe. Richiedere un export dedicato.',{status:413});
  for(const rawRow of data??[]){
   const row:unknown=rawRow;
   const record:Record<string,unknown>=row!==null && typeof row==='object' && !Array.isArray(row)
    ? row as Record<string,unknown> : {};
   if(modulo==='contabilita'&&!UUID_RE.test(edit)&&filter.q&&!matchesLocalSearch(String(record.descrizione??''),localSearchTerms(filter.q)))continue;
   if(terms.length&&fields.length&&!matchesLocalSearch(fields.map(key=>String(record[key]??'')).join(' '),terms))continue;
   lines.push(columns.map(k=>escapeCSV(record[k])).join(';'));
  }
  if((data?.length??0)<PAGE_SIZE)break;
 }
 const csv='\uFEFF'+lines.join('\r\n');
 return new Response(csv,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="sesto-${modulo}${filtered?'-filtrato':''}.csv"`,'Cache-Control':'no-store'}});
}
