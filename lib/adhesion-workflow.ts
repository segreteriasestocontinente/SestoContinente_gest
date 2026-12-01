export type GuidedAdhesionKind='attiva'|'riattiva'|'rinnovo'|'nuova_ammissione';
export type GuidedSeason={id:string;nome:string;attiva:boolean;dal:string;al:string};
export type GuidedMembership={id:string;stagione_id:string;stato:string;revisione_sempl:number;verbale_cda_id:string|null;cda_adesioni?:unknown};
export type GuidedChoice={kind:GuidedAdhesionKind;season:GuidedSeason;membership:GuidedMembership|null;label:string};
export function boardAllowsShortcut(link:unknown,verbale:string|null):boolean{
 if(link===null)return true;
 if(Array.isArray(link)){return link.length===0||link.length===1&&boardAllowsShortcut(link[0],verbale);}
 return typeof link==='object'&&link!==null&&typeof (link as {verbale_id?:unknown}).verbale_id==='string'&&(link as {verbale_id:string}).verbale_id===verbale;
}
export function guidedAdhesion(seasons:GuidedSeason[],memberships:GuidedMembership[]):GuidedChoice|null{
 const current=seasons.filter(s=>s.attiva);
 if(current.length!==1)return null;
 const season=current[0],existing=memberships.filter(m=>m.stagione_id===season.id);
 if(existing.length>1)return null;
 const membership=existing[0]??null;
 if(membership){
  if(!Number.isSafeInteger(membership.revisione_sempl)||membership.revisione_sempl<1||!boardAllowsShortcut(membership.cda_adesioni,membership.verbale_cda_id))return null;
  if(membership.stato==='da_perfezionare')return {kind:'attiva',season,membership,label:'Attiva adesione'};
  if(membership.stato==='sospesa')return {kind:'riattiva',season,membership,label:'Riattiva adesione'};
  return null;
 }
 const past=memberships.flatMap(m=>{const s=seasons.find(s=>s.id===m.stagione_id);return s&&s.al<season.dal?[{m,s}]:[];})
 .sort((a,b)=>b.s.dal.localeCompare(a.s.dal)||b.s.al.localeCompare(a.s.al)||a.m.id.localeCompare(b.m.id));
 const renewal=past[0]?.m.stato==='attiva';
 return {kind:renewal?'rinnovo':'nuova_ammissione',season,membership:null,label:renewal?'Rinnova adesione':memberships.length?'Nuova ammissione / rientro da verificare':'Nuova ammissione'};
}
export const isGuidedKind=(value:string):value is GuidedAdhesionKind=>['attiva','riattiva','rinnovo','nuova_ammissione'].includes(value);
