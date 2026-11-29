import CodaAdesioni from '@/components/CodaAdesioni';
import {requireStaff} from '@/lib/security';
import {PageHeader} from '@/components/ui/Primitives';
import {pageNumber,singleSearchParams} from '@/lib/module-ui';
import {UUID_RE} from '@/lib/course-tools';
import Link from 'next/link';
export default async function Page({searchParams}:{searchParams:Promise<{tipo?:string;q?:string;p?:string;persona?:string}>}){
 const {supabase}=await requireStaff(),params=singleSearchParams(await searchParams);
 const tipo=params.tipo==='tesseramenti'?'tesseramenti':'adesioni';
 const persona=params.persona&&UUID_RE.test(params.persona)?params.persona:'';
 return <><PageHeader area="secretariat" icon="users" title="Adesioni e tesseramenti da gestire" description="Completa le pratiche senza duplicare le anagrafiche."/><p><Link href="?tipo=adesioni">Adesioni</Link> · <Link href="?tipo=tesseramenti">Tesseramenti mancanti</Link></p><form method="get" className="form-grid"><input type="hidden" name="tipo" value={tipo}/>{persona&&<input type="hidden" name="persona" value={persona}/>}<label>Cerca socio<input name="q" defaultValue={params.q??''} maxLength={80}/></label><button className="button">Cerca</button></form><CodaAdesioni supabase={supabase} tipo={tipo} q={(params.q??'').slice(0,80)} persona={persona} pagina={pageNumber(params.p)} completa/></>;
}
