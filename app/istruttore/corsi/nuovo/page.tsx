import {redirect} from 'next/navigation';
import {requireUserForRender,readRolesForRender} from '@/lib/security';
import {PageHeader,Alert,ButtonLink} from '@/components/ui/Primitives';
import EditForm from '@/components/EditForm';
import {tutteLePagine} from '@/lib/pagine';
import {saveInstructorEdition} from '../actions';

export default async function NewInstructorEdition(){
 const {supabase,user}=await requireUserForRender();
 const {data:roles,error}=await readRolesForRender(supabase,user.id);
 if(error||!roles?.some(r=>r.ruolo==='istruttore'))redirect('/?msg=permessi');
 const [catalog,seasons]=await Promise.all([
  tutteLePagine((da,a)=>supabase.from('corsi').select('id,nome').order('nome').order('id').range(da,a)),
  supabase.from('stagioni').select('id,nome,dal,al').eq('attiva',true).order('dal'),
 ]);
 return <><PageHeader area="teaching" icon="course" title="Crea corso" actions={<ButtonLink href="/istruttore">I miei corsi</ButtonLink>}/>
 {catalog.error||seasons.error?<Alert tone="danger">Catalogo o stagioni non disponibili.</Alert>:
 <EditForm className="sc-card stack" action={saveInstructorEdition}>
  <label>Corso a catalogo<select name="corso_id" required defaultValue=""><option value="">Seleziona</option>{catalog.data?.map(c=><option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
  <label>Stagione<select name="stagione_id" required defaultValue={seasons.data?.length===1?seasons.data[0].id:''}><option value="">Seleziona</option>{seasons.data?.map(s=><option key={s.id} value={s.id}>{s.nome}</option>)}</select></label>
  <label>Nome dell’edizione<input name="nome" required maxLength={160}/></label>
  <label>Inizio<input type="date" name="inizio" required/></label>
  <label>Fine<input type="date" name="fine" required/></label>
  <label>Note<textarea name="note" maxLength={2000}/></label>
  <button className="button">Crea corso</button>
 </EditForm>}</>;
}
