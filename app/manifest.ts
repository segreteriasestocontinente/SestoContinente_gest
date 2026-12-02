import type {MetadataRoute} from 'next';
export default function manifest():MetadataRoute.Manifest{
 return {id:'/',name:'Sesto Continente – Gestionale',short_name:'Sesto Continente',description:'Gestionale associativo Sesto Continente',start_url:'/accedi',scope:'/',display:'standalone',background_color:'#ffffff',theme_color:'#102b40',lang:'it',icons:[{src:'/pwa-icon/192',sizes:'192x192',type:'image/png',purpose:'any'},{src:'/pwa-icon/512',sizes:'512x512',type:'image/png',purpose:'any'}]};
}
