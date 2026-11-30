'use server';
import {createClient} from '@/lib/supabase/server';
import {SEARCH_LIMIT,searchWords,resultLink,type SearchResponse,type SearchResult,type SearchCategory} from '@/lib/global-search';
import {localSearchTerms,matchesLocalSearch} from '@/lib/search-match';

/** Read-only, bounded searches in the current user's session. No privileged client. */
export async function globalSearch(raw:unknown):Promise<SearchResponse>{
 const words=searchWords(raw);
 const empty={results:[],partial:false};
 if(!words.length)return empty;
 try{
  const supabase=await createClient();
  const {data:{user},error:authError}=await supabase.auth.getUser();
  if(authError||!user)return {...empty,denied:true};
  const {data:enabled,error:enabledError}=await supabase.rpc('account_corrente_abilitato');
  if(enabledError||enabled!==true)return {...empty,denied:true};
  const {data:roles,error:roleError}=await supabase.from('ruoli_utente').select('ruolo').eq('utente_id',user.id);
  if(roleError)return {...empty,denied:true};
  const staff=(roles??[]).some(r=>r.ruolo==='amministratore'||r.ruolo==='segreteria');
  const instructor=(roles??[]).some(r=>r.ruolo==='istruttore');
  let partial=false;
  const results:SearchResult[]=[];
  const terms=localSearchTerms(words.join(' '));
  const fields=(row:Record<string,unknown>,keys:readonly string[])=>keys.map(k=>row[k]).filter(v=>typeof v==='string').join(' ');
  // Bound work per category, use the same authenticated client and mark incomplete results.
  // Stop on the seventh DISTINCT match, not the seventh enrollment row.
  const scan=async(category:SearchCategory,read:(from:number,to:number)=>PromiseLike<{data:unknown[]|null;error:unknown}>,keys:readonly string[],label:(r:Record<string,unknown>)=>string,id='id',mode?:string)=>{
   const seen=new Map<string,SearchResult>(),PAGE=250,MAX=2500;
   for(let offset=0;offset<MAX;offset+=PAGE){
    const r=await read(offset,offset+PAGE-1);
    if(r.error||!Array.isArray(r.data)){partial=true;return;}
    for(const raw of r.data){
     if(!raw||typeof raw!=='object')continue;
     const row=raw as Record<string,unknown>;
     if(!matchesLocalSearch(fields(row,keys),terms))continue;
     const item=resultLink(category,row[id],label(row),mode);
     if(item&&!seen.has(item.href))seen.set(item.href,item);
     if(seen.size>SEARCH_LIMIT){partial=true;results.push(...Array.from(seen.values()).slice(0,SEARCH_LIMIT));return;}
    }
    if(r.data.length<PAGE){results.push(...seen.values());return;}
   }
   partial=true;results.push(...seen.values());
  };
  const full=(r:Record<string,unknown>)=>fields(r,['cognome','nome']);
  const name=(r:Record<string,unknown>)=>typeof r.nome==='string'?r.nome:'';
  const jobs:PromiseLike<void>[]=[];
  if(staff){
   const people=supabase.from('persone').select('id,nome,cognome').order('cognome').order('nome').order('id');
   const students=supabase.from('gest_elenco_iscrizioni_corsi').select('id,persona_id,sort_nome,sort_cognome').in('stato',['iscritto','concluso']).order('sort_cognome').order('sort_nome').order('id');
   const courses=supabase.from('edizioni_corsi').select('id,nome').order('nome').order('id');
   const equipment=supabase.from('attrezzature').select('id,codice,categoria,marca,modello,matricola').order('codice').order('id');
   jobs.push(scan('Soci e persone',(da,a)=>people.range(da,a),['nome','cognome'],full));
   jobs.push(scan('Allievi',(da,a)=>students.range(da,a),['sort_nome','sort_cognome'],row=>full({nome:row.sort_nome,cognome:row.sort_cognome}),'persona_id'));
   jobs.push(scan('Corsi',(da,a)=>courses.range(da,a),['nome'],name));
   jobs.push(scan('Attrezzature',(da,a)=>equipment.range(da,a),['codice','categoria','marca','modello','matricola'],row=>[row.codice,row.categoria,row.marca,row.modello,row.matricola].filter(v=>typeof v==='string').join(' · ')));
  }else if(instructor){
   // Match the exact assignment scope of /istruttore. Truncation is explicit.
   jobs.push((async()=>{
    const links=await supabase.from('collegamenti_persone').select('persona_id').eq('utente_id',user.id).order('persona_id').limit(101);
    if(links.error){partial=true;return;}
    if((links.data?.length??0)>100)partial=true;
    const ids=(links.data??[]).slice(0,100).map(r=>r.persona_id);
    if(!ids.length)return;
    const assignments=await supabase.from('assegnazioni_istruttori').select('edizione_id').in('persona_id',ids).order('id').limit(201);
    if(assignments.error){partial=true;return;}
    if((assignments.data?.length??0)>200)partial=true;
    const editions=[...new Set((assignments.data??[]).slice(0,200).map(r=>r.edizione_id))];
    if(!editions.length)return;
    const query=supabase.from('edizioni_corsi').select('id,nome').in('id',editions).order('nome').order('id');
    await scan('Corsi',(da,a)=>query.range(da,a),['nome'],name,'id','instructor');
   })());
  }
  if(staff||instructor){
   let events=supabase.from('eventi_soci').select('id,titolo,destinazione');
   if(!staff)events=events.eq('responsabile_id',user.id);
   events=events.order('titolo').order('id');
   jobs.push(scan('Eventi',(da,a)=>events.range(da,a),['titolo','destinazione'],row=>typeof row.titolo==='string'?row.titolo:''));
  }
  // Deliberately only documents published for members, not health, personal or internal files.
  // The actual document handler checks authorization again. No storage URLs are fetched.
  const docs=supabase.from('documenti').select('id,nome').eq('ambito','associazione').eq('visibilita','soci').order('nome').order('id');
  jobs.push(scan('Documenti',(da,a)=>docs.range(da,a),['nome'],name));
  await Promise.all(jobs);
  const order=['Soci e persone','Allievi','Corsi','Eventi','Attrezzature','Documenti'];
  return {results:results.sort((a,b)=>order.indexOf(a.category)-order.indexOf(b.category)||a.label.localeCompare(b.label,'it')),partial};
 }catch{return {results:[],partial:true};}
}
