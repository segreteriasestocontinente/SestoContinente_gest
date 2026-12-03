/** RFC 5545 text escaping, UTC for timed events, exclusive end date for all-day events. */
export type CalendarEntry={id:string;kind:'lesson'|'event';title:string;start:string;end:string;location:string;cancelled:boolean};
const escapeText=(s:string)=>s.replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/;/g,'\\;').replace(/,/g,'\\,');
const utc=(v:string)=>new Date(v).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
function nextDay(v:string){const d=new Date(v+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10).replace(/-/g,'');}
function fold(line:string){const chunks:string[]=[];let current='',bytes=0;for(const c of line){const n=new TextEncoder().encode(c).length;if(bytes+n>75){chunks.push(current);current=' ';bytes=1;}current+=c;bytes+=n;}chunks.push(current);return chunks.join('\r\n');}
export function personalCalendarICS(items:CalendarEntry[],now=new Date()){
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Sesto Continente//Calendario personale//IT','CALSCALE:GREGORIAN','METHOD:PUBLISH'];
 for(const i of items){
  lines.push('BEGIN:VEVENT','UID:'+i.kind+'-'+i.id+'@sesto-continente','DTSTAMP:'+utc(now.toISOString()),'SUMMARY:'+escapeText(i.title));
  if(i.kind==='event')lines.push('DTSTART;VALUE=DATE:'+i.start.replace(/-/g,''),'DTEND;VALUE=DATE:'+nextDay(i.end));
  else lines.push('DTSTART:'+utc(i.start),'DTEND:'+utc(i.end));
  if(i.location)lines.push('LOCATION:'+escapeText(i.location));
  if(i.cancelled)lines.push('STATUS:CANCELLED');
  lines.push('END:VEVENT');
 }
 lines.push('END:VCALENDAR');return lines.map(fold).join('\r\n')+'\r\n';
}
