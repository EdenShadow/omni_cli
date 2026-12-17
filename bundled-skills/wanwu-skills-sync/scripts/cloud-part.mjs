import {createHash} from 'node:crypto';

// Standalone skill packages cannot depend on the host application's modules.
export async function putCloudPart(progress,bytes,hash,request){
 const offset=progress.received,size=bytes.length;
 const part={offset,size,md5:createHash('md5').update(bytes).digest('base64'),
  sha256:createHash('sha256').update(bytes).digest('hex'),...(offset+size===progress.size?{fileSha256:hash}:{})};
 const plan=await request({...part,cn:'prepare'});
 if(!plan.finishOnly){
  const url=new URL(plan.url),cn=url.origin==='https://wanwu-files-cn-1465647384.cos.ap-guangzhou.myqcloud.com';
  const regional=progress.regionalUpload===true;
  if(regional&&progress.region!==(cn?'cn':'hk'))throw Error('Upload region changed');
  if((!cn&&url.origin!=='https://wanwu-1465647384.cos.ap-hongkong.myqcloud.com')||url.username||url.password||url.hash||
   !url.searchParams.get('q-signature')||!url.searchParams.get('uploadId')||Number(url.searchParams.get('partNumber'))!==1+offset/4194304||
   url.pathname!==(cn?'':regional?'/chat/files':'/work/folders')+'/incoming/'+progress.id+'/0')throw Error('Invalid cloud target');
  const response=await fetch(url,{method:'PUT',body:bytes,credentials:'omit',redirect:'error',
   headers:{'Content-MD5':part.md5,'Content-Type':'application/octet-stream'},signal:AbortSignal.timeout(90000)});
  await response.body?.cancel();
  if(!response.ok)throw Error('Cloud upload failed ('+response.status+')');
 }
 return request({...part,cn:'finish'});
}
