import MyCourses from '../corsi/page';
/** Reuse the authorized personal lessons view; keep the old tab URL working. */
export default async function PersonalCalendar({searchParams}:{searchParams:Promise<{p?:string;msg?:string}>}){
 const params=await searchParams;
 return <MyCourses searchParams={Promise.resolve({...params,tab:'lezioni'})}/>;
}
