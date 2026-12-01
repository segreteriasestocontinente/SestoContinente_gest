import {requireUser} from '@/lib/security';
import {personalAgenda} from '@/lib/personal-agenda';
import {personalCalendarICS} from '@/lib/personal-ics';
export async function GET(){
 const result=await personalAgenda(await requireUser());
 const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
 if(result.error)return new Response('Calendario non verificabile',{status:503,headers});
 return new Response(personalCalendarICS(result.items),{headers:{...headers,'Content-Type':'text/calendar; charset=utf-8','Content-Disposition':'attachment; filename="sesto-continente.ics"'}});
}
