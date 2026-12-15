import {PageHeader} from '@/components/ui/Primitives';
import {notFound} from 'next/navigation';
import {applicationLegalConfig,labOfficialLegalEnabled} from '@/lib/application-config';
import {seedPrivacy} from '@/lib/legal-seed';
import {officialStatutoUrl} from '@/lib/statuto-public';
export const dynamic='force-dynamic';
export default async function TestDocument({searchParams}:{searchParams:Promise<{tipo?:string}>}){
 // In the isolated test mode these clearly labelled sample documents must be
 // readable before creating an Auth account, just like the public signup form.
 if(!applicationLegalConfig('00000000-0000-4000-8000-000000000001').testMode)notFound();
 const {tipo}=await searchParams;
 if(tipo!=='statuto'&&tipo!=='privacy')notFound();
 if(labOfficialLegalEnabled()){
  const statuto=officialStatutoUrl('https://www.sestocontinente.it/wp-content/uploads/2024/05/statuto_2024.pdf');
  return <main className="container narrow"><article className="panel"><PageHeader area="system" icon="document" marine eyebrow="SESTO CONTINENTE – COLLAUDO" title={tipo==='statuto'?'Statuto ufficiale · 2024':seedPrivacy.title}/>
  <p className="notice warning"><strong>LAB — TEST-COLLAUDO-1.</strong> Documento ufficiale consultato a fini di prova. Usa esclusivamente dati inventati. Le dichiarazioni e le domande registrate in questo ambiente sono simulate e non costituiscono adesioni o accettazioni reali.</p>
  {tipo==='statuto'?<><p>Edizione 2024, pubblicata sul sito ufficiale dell'associazione.</p>{statuto&&<p><a className="button" href={statuto} target="_blank" rel="noopener noreferrer">Apri / scarica lo Statuto ufficiale (PDF)</a></p>}</>:<><p className="muted">ASD Subacquea Sesto Continente · Versione {seedPrivacy.version}</p><p><a href={'/informativa-privacy/download?versione='+encodeURIComponent(seedPrivacy.version)}>Scarica l’informativa ufficiale</a></p><div style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{seedPrivacy.body}</div></>}
  <p>Chiudi questa scheda per tornare alla compilazione.</p></article></main>;
 }
 return <main className="container narrow"><article className="panel"><PageHeader area="system" icon="document" marine eyebrow="SESTO CONTINENTE – COLLAUDO" title={tipo==='statuto'?'Statuto di prova':'Informativa privacy di prova'}/><p className="notice warning"><strong>Documento fittizio — TEST-COLLAUDO-1.</strong> Non è uno statuto né un’informativa ufficiale. Non ha valore legale.</p><p>Questo documento serve unicamente per simulare la lettura e la conferma nel flusso di adesione. Utilizza esclusivamente identità e recapiti inventati. Le operazioni di collaudo possono essere registrate nel database utilizzato dal gestionale.</p><p>Nessun consenso reale relativo alle immagini o al trattamento dei dati è richiesto da questo documento di prova.</p><p>Chiudi questa scheda per tornare alla compilazione.</p></article></main>;
}
