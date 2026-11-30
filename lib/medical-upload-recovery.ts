// No deletion on an uncertain provider response. An identical retry is safe.
export async function medicalUploadReady(bytes:Buffer, upload:()=>Promise<{error:unknown}>, download:()=>Promise<{error:unknown;data:Blob|null}>):Promise<boolean>{
 try{
  const result=await upload();
  if(!result.error)return true;
 }catch{/* response may have been lost */}
 try{
  const stored=await download();
  return !stored.error&&!!stored.data&&Buffer.from(await stored.data.arrayBuffer()).equals(bytes);
 }catch{return false;}
}
