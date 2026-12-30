import 'server-only';
import {notFound} from 'next/navigation';
import {requireUser} from '@/lib/security';
export type Row=Record<string,unknown>;
export type Page={items:Row[];more:boolean;page:number};
export const ROOT='/organi-sociali/cda-v14';
export const PERSONAL='/area-personale/cda-v14';
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const str=(r:Row,k:string)=>typeof r[k]==='string'||typeof r[k]==='number'?String(r[k]):'';
export const records=(r:unknown):Row[]=>Array.isArray(r)?r.filter((x):x is Row=>!!x&&typeof x==='object'&&!Array.isArray(x)):[];
export const record=(r:unknown):Row=>r&&typeof r==='object'&&!Array.isArray(r)?r as Row:{};
export const pageNo=(p:unknown)=>typeof p==='string'&&/^\d{1,4}$/.test(p)&&Number(p)>=1&&Number(p)<=4000?Number(p):1;
export async function cdaClient(){
 if(process.env.CDA_V14_BETA!=='1')notFound();
 const {supabase}=await requireUser();
 return async(op:string,args:Record<string,unknown>={})=>{
  const {data,error}=await supabase.rpc('cda_beta',{p_op:op,p_args:args});
  if(error||data==null)throw new Error('Operazione CdA non disponibile');
  return record(data);
 };
}
export type Call=Awaited<ReturnType<typeof cdaClient>>;
export async function cdaPage(call:Call,op:string,p:number,args:Record<string,unknown>={}):Promise<Page>{
 const r=await call(op,{...args,page:p});
 if(!Array.isArray(r.items)||r.items.length>25||typeof r.more!=='boolean'||r.page!==p)throw new Error('Pagina CdA non valida');
 return {items:records(r.items),more:r.more,page:p};
}

export async function cdaDocumentClient():Promise<Call>{
 if(process.env.CDA_V14_BETA!=='1')notFound();
 const {supabase}=await requireUser();
 return async(op,args={})=>{
  const {data,error}=await supabase.rpc('cda_beta_documenti',{p_op:op,p_args:args});
  if(error||data==null)throw new Error('Operazione documentale CdA non disponibile');
  return record(data);
 };
}
export const rendererConfigured=()=>/^[a-f0-9]{64}$/.test(process.env.CDA_V14_GUIDED_RENDER_KEY??process.env.CDA_V14_RENDER_KEY??'');
