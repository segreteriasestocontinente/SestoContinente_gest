import Link from 'next/link';
import {requireStaffForRender,readRolesForRender} from '@/lib/security';
import {PageHeader,Alert} from '@/components/ui/Primitives';
import {oggiTessere} from '@/lib/tesseramenti-validita';
import Registro from './Registro';
import type {Adesione,Ente,Stagione,Tessera} from './types';
import './tesseramenti.css';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const id=(v:unknown)=>typeof v==='string'&&uuid.test(v)?v:'';
type Params={q?:string;stagione?:string;persona?:string;adesione?:string;edit?:string;nuovo?:string};
export default async function Tesseramenti({searchParams}:{searchParams:Promise<Params>}){
 const {supabase,user}=await requireStaffForRender(),p=await searchParams;
 const [roles,seasonResult,issuerResult]=await Promise.all([readRolesForRender(supabase,user.id),supabase.from('stagioni').select('id,nome,dal,al,attiva').order('dal',{ascending:false}),supabase.from('enti_tesseramento_p321').select('id,nome,ambito_numero,numero_obbligatorio,numero_case_sensitive,regola_scadenza,giorni_validita,attivo,predefinito').order('nome')]);
 const head=<PageHeader eyebrow="Segreteria" area="secretariat" icon="archive" marine title="Tesseramenti" description="Registra, rinnova e controlla le tessere dei soci in un unico elenco."/>;
 if(roles.error||seasonResult.error||issuerResult.error)return <>{head}<Alert tone="danger" announce>Registro non verificabile. Nessuna operazione è disponibile. <Link href="/gestionale/moduli/tesseramenti">Riprova</Link></Alert></>;
 const seasons=seasonResult.data as Stagione[],enti=issuerResult.data as Ente[];
 let adhesion=id(p.adesione),edit=id(p.edit),person=id(p.persona),targetSeason=id(p.stagione);
 if(edit){
  const x=await supabase.from('tesseramenti').select('adesione_id').eq('id',edit).maybeSingle();
  if(x.error||!x.data)return <>{head}<Alert tone="warning">Tessera non disponibile. <Link href="/gestionale/moduli/tesseramenti">Torna al registro</Link></Alert></>;
  adhesion=x.data.adesione_id;
 }
 if(adhesion){
  const x=await supabase.from('adesioni').select('persona_id,stagione_id').eq('id',adhesion).maybeSingle();
  if(x.error||!x.data)return <>{head}<Alert tone="warning">Adesione non disponibile. <Link href="/gestionale/moduli/tesseramenti">Torna al registro</Link></Alert></>;
  person=x.data.persona_id;targetSeason=x.data.stagione_id;
 }
 const season=seasons.find(s=>s.id===targetSeason)||seasons.find(s=>s.attiva);
 if(!season)return <>{head}<Alert tone="warning">Nessuna stagione selezionata o attiva. {seasons.map(s=><p key={s.id}><Link href={'?stagione='+s.id}>{s.nome}</Link></p>)}</Alert></>;
 type Raw={id:string;persona_id:string;stato:string;persone:{nome:string;cognome:string};tesseramenti:Tessera[]};
 const rows:Adesione[]=[];
 for(let offset=0;;offset+=250){
  const r=await supabase.from('adesioni').select('id,persona_id,stato,persone!inner(nome,cognome),tesseramenti(id,adesione_id,ente_id,ente,numero_tessera,emessa_il,scade_il,stato,note,revisione,numero_obbligatorio_snapshot,rinnovi_tessere_programmati(id,decorrenza_il,scade_il,stato,fonte,revisione_attesa),attestazioni_tessere_esterne(id,revisione,associazione,riferimento,verificata_il))').eq('stagione_id',season.id).order('id').range(offset,offset+249);
  if(r.error)return <>{head}<Alert tone="danger" announce>Impossibile verificare l’elenco completo. Non verranno mostrati conteggi parziali. <Link href="/gestionale/moduli/tesseramenti">Riprova</Link></Alert></>;
  rows.push(...(r.data as unknown as Raw[]).map(x=>({id:x.id,persona_id:x.persona_id,stato:x.stato,nome:x.persone.nome,cognome:x.persone.cognome,tesseramenti:x.tesseramenti})));
  if(r.data.length<250)break;
 }
 rows.sort((a,b)=>(a.cognome+' '+a.nome).localeCompare(b.cognome+' '+b.nome,'it')||a.id.localeCompare(b.id));
 return <>{head}{person&&rows.some(row=>row.persona_id===person)&&<div className="sc-row-actions"><Link className="sc-button sc-button-secondary" href={'/gestionale/soci/'+person+'?tab=tesseramenti'}>Torna alla scheda socio</Link><span className="muted">Elenco contestuale alla scheda selezionata</span></div>}<Registro key={season.id} righe={rows} enti={enti} stagioni={seasons} stagione={season} oggi={oggiTessere()} admin={roles.data?.some(r=>r.ruolo==='amministratore')??false} initialPerson={person} initialAdhesion={adhesion} initialEdit={edit} initialNew={p.nuovo==='1'} initialQuery={typeof p.q==='string'?p.q.slice(0,80):''}/></>;
}
