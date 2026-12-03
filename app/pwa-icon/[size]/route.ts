import {ImageResponse} from 'next/og';
import {createElement} from 'react';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
export const runtime='nodejs';
export const dynamic='force-static';
export function generateStaticParams(){return [{size:'192'},{size:'512'}];}
export async function GET(_request:Request,{params}:{params:Promise<{size:string}>}){
 const {size}=await params;if(size!=='192'&&size!=='512')return new Response(null,{status:404});
 const width=Number(size);
 const icon='data:image/png;base64,'+(await readFile(join(process.cwd(),'public','brand','favicon.png'))).toString('base64');
 return new ImageResponse(createElement('div',{style:{display:'flex',width:'100%',height:'100%',alignItems:'center',justifyContent:'center',background:'#ffffff'}},createElement('img',{src:icon,width:Math.floor(width*.82),height:Math.floor(width*.82)})),{width,height:width});
}
