import Link from 'next/link';
import {PageHeader,Alert} from '@/components/ui/Primitives';
import {requireAdmin,formatDate} from '@/lib/security';
import {DataTable,Pagination} from '@/components/ui/DataTable';
import {pageNumber,singleSearchParams,listHref} from '@/lib/module-ui';

export const dynamic='force-dynamic';
export default async function RecuperoDocumenti({searchParams}:{searchParams:Promise<{p?:string}>}){
 const {supabase}=await requireAdmin();
 const {p}=singleSearchParams(await searchParams);
 const page=pageNumber(p),size=30;
 // Existing authenticated client and existing RLS; no service credentials.
 // PostgREST anti-join: only reservations without a corresponding certificate.
 const {data:rows,error,count}=await supabase.from('documenti')
  .select('id,caricato_il,certificati_medici()',{count:'exact'})
  .eq('categoria','Certificato medico').not('impronta_invii_p0','is',null)
  .is('certificati_medici',null).order('caricato_il').order('id')
  .range((page-1)*size,page*size-1);
 const now=Date.now();
 return <>
  <PageHeader area="certificate" icon="certificate" marine eyebrow="Archivio riservato" title="Caricamenti da verificare" description="Registro amministrativo in sola lettura dei certificati non ancora registrati."/>
  <div className="sc-row-actions"><Link className="sc-button sc-button-secondary" href="/gestionale/moduli/certificati">Torna ai certificati medici</Link></div>
  <Alert tone="warning">Una prenotazione incompleta non dimostra che un file sia mancante o che il caricamento sia terminato. Chiedi al mittente di ripetere lo stesso invio con lo stesso file e le stesse date. Nessuna cancellazione automatica.</Alert>
  {error||count===null||!Array.isArray(rows)?<Alert tone="danger">Registro non disponibile. Riprova.</Alert>:<>
   <section className="sc-card"><h2>{count} caricamenti non completati</h2>
   <DataTable label="Prenotazioni incomplete" mobileCards><thead><tr><th>Riferimento</th><th>Data prenotazione</th><th>Stato</th></tr></thead><tbody>
   {rows.map(r=><tr key={r.id}><td data-label="Riferimento" style={{overflowWrap:'anywhere'}}>{r.id}</td><td data-label="Data prenotazione">{formatDate(r.caricato_il)}</td><td data-label="Stato">{now-Date.parse(r.caricato_il)>3600000?'Da verificare':'Recente, potrebbe essere in corso'}</td></tr>)}
   {!rows.length&&<tr><td className="empty-cell" colSpan={3}>Nessun caricamento in questa pagina.</td></tr>}
   </tbody></DataTable></section>
   <Pagination page={page} size={size} count={count} href={p=>listHref({p:String(p)})}/>
  </>}
 </>;
}
