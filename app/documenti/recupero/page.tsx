import {redirect} from 'next/navigation';
export default async function RecuperoDocumentiRedirect({searchParams}:{searchParams:Promise<{p?:string}>}){
 const {p}=await searchParams;
 redirect('/area-personale/certificato/recupero'+(typeof p==='string'&&/^\d+$/.test(p)?'?p='+p:''));
}
