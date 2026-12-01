import Link from 'next/link';
import AdhesionQuickAction from '@/components/AdhesionQuickAction';
import {guidedAdhesion,type GuidedSeason,type GuidedMembership} from '@/lib/adhesion-workflow';
import {localSearchTerms,matchesLocalSearch} from '@/lib/search-match';
import {statoTessera,oggiTessere,tesseraLabel,tesseraTone} from '@/lib/tesseramenti-validita';
import {DataTable,Pagination} from '@/components/ui/DataTable';
import {Alert,StatusBadge} from '@/components/ui/Primitives';
import {tutteLePagine} from '@/lib/pagine';
import type {createClient} from '@/lib/supabase/server';
type Tipo='adesioni'|'tesseramenti';
export default async function CodaAdesioni({supabase,tipo,q='',persona='',pagina=1,completa=false}:{supabase:Awaited<ReturnType<typeof createClient>>;tipo:Tipo;q?:string;persona?:string;pagina?:number;completa?:boolean}){
 const terms=localSearchTerms(q);
 // SEMPL-005 / D18: only the card queue needs the nested tesseramenti rows.
 const result=await tutteLePagine((da,a)=>{
  let query=supabase.from('adesioni').select(tipo==='adesioni'?'id,persona_id,stagione_id,stato,revisione_sempl,verbale_cda_id,cda_adesioni(verbale_id),persone!inner(nome,cognome),stagioni!inner(id,nome,attiva,dal,al)':'id,persona_id,stato,persone!inner(nome,cognome),stagioni!inner(nome,attiva),tesseramenti(id,stato,emessa_il,scade_il,numero_tessera,numero_obbligatorio_snapshot)').order('id').range(da,a);
  if(tipo==='adesioni')query=query.eq('stato','da_perfezionare');
  else query=query.in('stato',['attiva','da_perfezionare']).eq('stagioni.attiva',true);
  if(persona)query=query.eq('persona_id',persona);
  return query;
 });
 type R=GuidedMembership&{persona_id:string;persone:{nome:string;cognome:string};stagioni:GuidedSeason;tesseramenti?:{id:string;stato:string;emessa_il:string|null;scade_il:string;numero_tessera:string|null;numero_obbligatorio_snapshot:boolean}[]};
 const missingCards=tipo==='tesseramenti'&&((result.data??[]) as unknown as R[]).some(row=>!Array.isArray(row.tesseramenti));
 const readError=Boolean(result.error||missingCards);
 const oggi=oggiTessere();
 const gestibili=(row:R)=>(row.tesseramenti??[]).filter(t=>statoTessera(t,oggi)!=='valida');
 const rows=((result.data??[]) as unknown as R[]).filter(row=>(tipo==='adesioni'||(row.tesseramenti?.length===0||gestibili(row).length>0))&&matchesLocalSearch(row.persone.cognome+' '+row.persone.nome,terms)).sort((a,b)=>(a.persone.cognome+' '+a.persone.nome).localeCompare(b.persone.cognome+' '+b.persone.nome,'it'));
 const size=completa?30:8,heading=tipo==='adesioni'?'Adesioni da perfezionare':'Tesseramenti da registrare';
 const href=(p:number)=>'/gestionale/adesioni-da-gestire?'+new URLSearchParams({tipo,q,p:String(p),...(persona?{persona}:{})}).toString();
 return <section className="sc-card"><h2>{heading}{!readError?' ('+rows.length+')':''}</h2><p>{tipo==='adesioni'?'Include le adesioni inserite manualmente e quelle provenienti da domande online. Non sono nuove domande da approvare due volte.':'Soci della stagione attiva senza tessere o con tessere da verificare, completare o rinnovare.'}</p>
 {readError?<Alert tone="danger">Elenco non verificabile. Riprova.</Alert>:<DataTable label={heading} mobileCards><thead><tr><th>Socio</th><th>Stagione</th><th>Adesione</th><th>Azioni</th></tr></thead><tbody>{rows.slice((pagina-1)*size,pagina*size).map(row=><tr key={row.id}><td data-label="Socio"><Link href={'/gestionale/soci/'+row.persona_id}>{row.persone.cognome} {row.persone.nome}</Link></td><td data-label="Stagione">{row.stagioni.nome}</td><td data-label="Adesione"><StatusBadge tone={row.stato==='attiva'?'success':'warning'}>{row.stato==='attiva'?'Attiva':'Da perfezionare'}</StatusBadge></td><td data-label="Azioni">{tipo==='adesioni'&&(()=>{const choice=guidedAdhesion([row.stagioni],[row]);return choice&&<AdhesionQuickAction choice={choice} persona={row.persona_id}/>;})()}{tipo==='tesseramenti'&&(row.tesseramenti?.length??0)>0?<>{gestibili(row).map(t=>{const s=statoTessera(t,oggi);return <div key={t.id}><StatusBadge tone={tesseraTone(s)}>{tesseraLabel(s)}</StatusBadge> <Link href={'/gestionale/moduli/tesseramenti?edit='+t.id+'&persona='+row.persona_id}>Gestisci tessera</Link></div>;})}</>:<Link href={tipo==='adesioni'?'/gestionale/moduli/adesioni?edit='+row.id+'&persona='+row.persona_id:'/gestionale/moduli/tesseramenti?nuovo=1&persona='+row.persona_id+'&adesione='+row.id}>{tipo==='adesioni'?'Gestisci adesione':'Registra tesseramento'}</Link>}</td></tr>)}{!rows.length&&<tr><td colSpan={4}>Nessun elemento da gestire.</td></tr>}</tbody></DataTable>}
 {!readError&&!completa&&rows.length>size&&<Link href={href(1)}>Vedi elenco completo ({rows.length})</Link>}
 {completa&&<Pagination page={pagina} size={size} count={readError?null:rows.length} href={href} label="adesioni"/>}</section>;
}
