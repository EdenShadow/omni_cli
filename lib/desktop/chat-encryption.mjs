import {createHash as attachmentHash} from 'node:crypto';
import {sendRecord} from './mainland-upload.mjs';
import {signedRangeReader} from '../shared/mainland-upload.mjs';
import {regionalDownload} from './cdn-download.mjs';
import {nasReader,stageNas} from '../shared/nas-transfer.mjs';
import {prepareBotMentions,botReplyChunks} from './bot-mentions.mjs';
import {hasBotMention} from '../shared/chat-mentions.mjs';
import {sessionTargetFromMentions} from '../shared/session-mentions.mjs';
import {ChatKeyring,seal} from '../shared/chat-crypto.mjs';
import {commandErrorContext} from '../shared/command-error.mjs';
import {fileSecret,encryptFileRecord,decryptFileRecord,encryptedFileSize,CHAT_FILE_PLAIN,CHAT_FILE_RECORD} from '../shared/chat-file-crypto.mjs';
import {mkdir,open,rename,rm} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import path from 'node:path';
import {nativeVideoPoster} from './video-poster.mjs';
import {chatFileName} from '../shared/chat-attachments.mjs';
import {redactSecrets,submissionCommandId,maskedSubmissionPreview} from '../shared/conversation-privacy.mjs';

export class NativeChatEncryption {
 constructor(bridge){this.bridge=bridge;this.rings=new Map();}
 ring(){
  const b=this.bridge,scope=JSON.stringify([b.store.endpoint,b.store.userId,b.store.device?.id]);let ring=this.rings.get(scope);
  if(!ring){ring=new ChatKeyring({load:async()=>b.store.chatKeyrings?.[scope],save:async state=>{b.store.chatKeyrings||={};b.store.chatKeyrings[scope]=state;b.save();},request:(p,m,body)=>{if(b.stopped||scope!==JSON.stringify([b.store.endpoint,b.store.userId,b.store.device?.id]))throw Error('Chat identity changed');return b.request('/api'+p.replace(/^\/projects\/([^/]+)\/chat-keys/,'/bridge/chat-keys/$1'),m,body,true);}});this.rings.set(scope,ring);}return ring;
 }
 async sync(){
  const b=this.bridge;if(this.syncing||b.stopped||!b.store.deviceToken)return;this.syncing=true;
  try{const me=await b.request('/api/bridge/chat-projects','GET',undefined,true);for(const p of me.projects||[])try{await this.ring().sync(p.id);}catch{/* Removed projects cannot obtain or distribute keys. */}}finally{this.syncing=false;}
 }
 async decode(message){for(let attempt=0;;attempt++){try{return await this.ring().decrypt(message.projectId,[message.senderId,message.clientId],message.secure);}catch(e){if(e.code!=='CHAT_KEY_PENDING'||attempt>=15||this.bridge.stopped)throw e;await new Promise(r=>setTimeout(r,1000));}}}
 async receipt(result){if(!result.message?.secure)return result;const message=result.message,payload=await this.decode(message);return {...result,message:{...message,kind:payload.kind,text:payload.text,duration:payload.duration,mime:payload.kind==='voice'?payload.files[0]?.mime:undefined,attachments:(message.attachments||[]).map((f,i)=>({...f,name:payload.files[i].name,mime:payload.files[i].mime,size:payload.files[i].size,sha256:undefined}))}};}
 async attachmentRecords(remote,endpoint,meta){
  const request=(p,m,b)=>this.bridge.request(p,m,b,true);
  if(remote.cloudOnly){
   const url=endpoint+(endpoint.includes('?')?'&':'?')+'cdn=1&cn=1&offset=0';
   const read=signedRangeReader(remote.size,async()=>(await request(url,'GET')).download,
    (target,init)=>target.origin==='https://download.wanwu321.com'?regionalDownload(target,init):fetch(target,init));
   return async(index,offset)=>decryptFileRecord(meta,index,await read(offset,Math.min(remote.size,offset+CHAT_FILE_RECORD)-1));
  }
  let lan=remote.nasTransfer&&await nasReader(request,endpoint);
  let delivery;
  return async(index,offset)=>{
   if(lan){try{const bytes=await lan(index);return lan.originalIM?bytes:await decryptFileRecord(meta,index,bytes);}catch{lan=null;}}
   if(remote.nasTransfer){
    const suffix=endpoint.includes('?')?'&':'?';
    if(delivery===undefined){await stageNas(request,endpoint,'stageNas');delivery=(await request(endpoint+suffix+'cdn=1&offset=0','GET')).download||null;}
    if(delivery){
     const end=Math.min(remote.size,offset+CHAT_FILE_RECORD)-1;
     try{
      const res=await regionalDownload(delivery.url,{credentials:'omit',redirect:'error',headers:{Range:`bytes=${offset}-${end}`},signal:AbortSignal.timeout(45000)});
      if(res.status!==206||res.headers.get('content-range')!==`bytes ${offset}-${end}/${remote.size}`||Number(res.headers.get('content-length'))!==end-offset+1){await res.body?.cancel();throw Error('Invalid CDN range');}
      return await decryptFileRecord(meta,index,new Uint8Array(await res.arrayBuffer()));
     }catch{delivery=null;}
    }
   }
   const result=await request(endpoint+(endpoint.includes('?')?'&':'?')+'offset='+offset,'GET');
   if(result.offset!==offset)throw Error('Invalid attachment offset');
   return decryptFileRecord(meta,index,Buffer.from(result.data,'base64'));
  };
 }
 async prepare(c){
  const message=c.options.groupChat.encryptedMessage,payload=await this.decode(message);
  if(payload.botRequest!==true||payload.kind!=='text'||typeof payload.text!=='string'||payload.text.length>4000||payload.files?.length!==(message.attachments||[]).length)throw Error('Invalid encrypted IM command');
  const {recipientId,sessionTarget:target}=c.options.groupChat;
  if(recipientId!==message.recipientId||recipientId&&(target||payload.sessionTarget||!hasBotMention(payload.text,payload.files.map(f=>f.name))))
   throw Error('Invalid private Bot mention');
  if(target||payload.sessionTarget){
   const signed=payload.sessionTarget,mention=sessionTargetFromMentions(payload.text,payload.mentions||[],payload.files.map(f=>f.name));
   if(!target||!signed||!mention||['sessionId','deviceId','alias'].some(k=>target[k]!==signed[k]||target[k]!==mention[k])||target.sessionId!==c.session_id||target.deviceId!==this.bridge.store.device?.id)throw Error('Encrypted session target changed');
  }
  const dir=path.join(this.bridge.dataDir,'session-attachments',c.id);await mkdir(dir,{recursive:true,mode:0o700});const attachments=[];
  for(let index=0;index<payload.files.length;index++){
   const meta=payload.files[index],remote=message.attachments[index],size=encryptedFileSize(meta.size);
   if(remote.size!==size)throw Error('Encrypted attachment metadata changed');
   const target=path.join(dir,remote.id+'-'+chatFileName(meta.name)),part=target+'.part',out=await open(part,'w',0o600);
   try{
    const read=await this.attachmentRecords(remote,`/api/bridge/chat-file/${message.projectId}/${message.id}/${remote.id}`,meta);
    for(let offset=0,record=0;offset<size;record++){
     const plain=await read(record,offset);if(plain.length+16!==Math.min(CHAT_FILE_RECORD,size-offset))throw Error('Encrypted file record missing');
     await out.writeFile(plain);offset+=plain.length+16;
    }
    await out.close();await rename(part,target);
    let location=target;
    if(meta.folder){location=path.join(dir,remote.id+'-folder');const {unpackFolder}=await import('./folder-archive.mjs');await unpackFolder(target,location,()=>{if(this.bridge.cancelledCommands?.has(c.id))throw Error('Cancelled');});await rm(target,{force:true});}
    attachments.push({id:remote.id,name:meta.name,mime:meta.mime,size:meta.size,path:location,...(meta.folder?{kind:'folder'}:{})});
   }finally{await out.close().catch(()=>{});await rm(part,{force:true});}
  }
  return {prompt:payload.text,attachments};
 }
 async uploadFiles(request,handles,state){
  const files=[];
  for(let i=0;i<handles.length;i++){
   const file=handles[i];let saved=state.uploads[i];
   if(saved?.committed){files.push(saved.meta);continue;}
   if(saved&&saved.stamp!==file.stamp)throw Error('File changed; use a new send ID');
   if(!saved){saved={stamp:file.stamp,meta:{...fileSecret({name:file.name,mime:file.mime,size:file.size}),poster:await nativeVideoPoster(file)}};state.uploads[i]=saved;}
   let upload;if(saved.id)try{upload=await request({action:'chat-upload',method:'GET',uploadId:saved.id});}catch(e){if(e.status!==404)throw e;}
   if(!upload){upload=await request({action:'chat-upload',method:'POST',body:{regionalUpload:true,name:saved.meta.id+'.bin',mime:'application/octet-stream',size:encryptedFileSize(file.size),purpose:saved.meta.folder?'encrypted-folder':'encrypted-chat'}});saved.id=upload.id;}
   let failures=0,cached;
   const digest=upload.cloudOnly&&!upload.ready?attachmentHash('sha256'):null;
   // Rebuild only the local hash on resume; never resend acknowledged bytes.
   for(let i=0;digest&&i*CHAT_FILE_RECORD<upload.received;i++){
    const start=i*CHAT_FILE_PLAIN,plain=Buffer.alloc(Math.min(CHAT_FILE_PLAIN,file.size-start));
    let pos=0;while(pos<plain.length){const {bytesRead}=await file.file.read(plain,pos,plain.length-pos,start+pos);if(!bytesRead)throw Error('File changed while uploading');pos+=bytesRead;}
    digest.update(await encryptFileRecord(saved.meta,i,plain));
   }
   while(!upload.ready){
    const offset=upload.received;if(offset%CHAT_FILE_RECORD)throw Error('Invalid encrypted upload offset');const index=offset/CHAT_FILE_RECORD,wanted=Math.min(CHAT_FILE_PLAIN,file.size-index*CHAT_FILE_PLAIN),plain=Buffer.alloc(wanted);let read=0;
    while(read<wanted){const {bytesRead}=await file.file.read(plain,read,wanted-read,index*CHAT_FILE_PLAIN+read);if(!bytesRead)throw Error('File changed while encrypting');read+=bytesRead;}
    // Reuse the exact ciphertext after a lost acknowledgement, even if a
    // local process edits the source file while this upload is retrying.
    const data=cached?.offset===offset?cached.data:await encryptFileRecord(saved.meta,index,plain);cached={offset,data};
    if(digest&&offset+data.length===upload.size)upload.fileSha256=digest.copy().update(data).digest('hex');
    try{upload=await sendRecord(upload,data,(method,body)=>request({action:'chat-upload',method,uploadId:saved.id,body}));failures=0;}catch(e){if(++failures>3)throw e;upload=await request({action:'chat-upload',method:'GET',uploadId:saved.id});if(upload.received===offset)continue;if(upload.received!==offset+plain.length+16)throw Error('Invalid encrypted upload progress');}
    if(upload.received<=offset)throw Error('Invalid upload progress');digest?.update(data);
   }
   const stat=await file.file.stat();if(file.stamp!==[stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':'))throw Error('File changed while encrypting');files.push(saved.meta);
  }
  return files;
 }
 // Only retry a stale membership epoch. Reuse the message ID and uploaded
 // ciphertext so a key change never requires uploading the file again.
 async postChat(request,projectId,senderId,body,payload){
  const ring=this.ring();
  for(let attempt=0;;attempt++){
   const secure=await ring.encrypt(projectId,[senderId,body.id],payload,{reuseActive:true});
   if(ring!==this.ring()||this.bridge.stopped)throw Error('Chat account changed');
   try{return await request({action:'chat-send',...body,secure});}
   catch(e){
    if(attempt>=2||!e.message?.includes('CHAT_KEY_EPOCH_CHANGED'))throw e;
    await ring.sync(projectId);
   }
  }
 }
 async send(request,context,input,handles,state){
  const projectId=context.project.id,senderId=context.session.userId;if(!senderId)throw Error('Update the server for encrypted IM');
  const files=await this.uploadFiles(request,handles,state);
  const payload={kind:input.action==='voice'?'voice':'text',text:input.text||'',mentions:input.mentions||[],files,...(input.duration?{duration:input.duration}:{})};
  const body={id:input.id,...(input.to?{to:input.to}:{}),attachments:state.uploads.map(s=>({uploadId:s.id})),...(input.autoplay?{autoplay:true}:{})};
  return this.receipt(await this.postChat(request,projectId,senderId,body,payload));
 }
 async final(c,text){
  const request=body=>this.bridge.request(`/api/bridge/skill-assistant/${c.id}`,'POST',body,true);
  const mention=await prepareBotMentions(request,text);
  const projectId=c.project_id,replyTo=c.options.groupChat?.sessionTarget?c.options.groupChat.messageId:undefined;
  for(const chunk of botReplyChunks(text,mention.mentions)){
   const {offset}=chunk;
   // Stable receipt IDs across retries and app restarts.
   const digest=createHash('sha256').update(c.id+':encrypted-final:'+offset).digest('hex'),id=`${digest.slice(0,8)}-${digest.slice(8,12)}-4${digest.slice(13,16)}-a${digest.slice(17,20)}-${digest.slice(20,32)}`;
   const old=await request({action:'chat-status',id});if(old.status==='sent')continue;
   const reference=replyTo?{replyTo}:{};
   await this.postChat(request,projectId,c.user_id,{id,attachments:[],...reference},{...reference,kind:'text',text:chunk.text,mentions:chunk.mentions,files:[]});
  }
 }

 async prepareTask(c){
  const dispatch=c.options.taskDispatch,payload=await this.ring().decrypt(c.project_id,c.options.secureCommand?['command',c.session_id,c.id]:['task',dispatch.batchId,dispatch.key],c.options.secureCommand||dispatch.secureTask),remotes=c.options.attachments||[];
  if(typeof payload.prompt!=='string'||payload.prompt.length>30000||!Array.isArray(payload.files)||payload.files.length!==remotes.length)throw Error('Invalid encrypted task');
  const dir=path.join(this.bridge.dataDir,'session-attachments',c.id);await mkdir(dir,{recursive:true,mode:0o700});const attachments=[];
  for(let i=0;i<remotes.length;i++){
   const remote=remotes[i],meta=payload.files[i];if(remote.size!==encryptedFileSize(meta.size))throw Error('Encrypted task attachment changed');
   const target=path.join(dir,remote.id+'-'+chatFileName(meta.name)),part=target+'.part',out=await open(part,'w',0o600);
   try{const read=await this.attachmentRecords(remote,`/api/commands/${c.id}/attachment?id=${remote.id}`,meta);for(let offset=0,record=0;offset<remote.size;record++){
    if(this.bridge.cancelledCommands?.has(c.id))throw Object.assign(Error('Task cancelled'),{code:'WANWU_CANCELLED'});
    const plain=await read(record,offset);
    if(plain.length+16!==Math.min(CHAT_FILE_RECORD,remote.size-offset))throw Error('Encrypted attachment incomplete');
    await out.writeFile(plain);offset+=plain.length+16;
   }await out.close();await rename(part,target);}finally{await out.close().catch(()=>{});await rm(part,{force:true});}
   let location=target;if(meta.folder){const {unpackFolder}=await import('./folder-archive.mjs');location=path.join(dir,remote.id+'-folder');await unpackFolder(target,location,()=>{if(this.bridge.cancelledCommands?.has(c.id))throw Error('Cancelled');});await rm(target,{force:true});}
   attachments.push({id:remote.id,name:meta.name,mime:meta.mime,size:meta.size,path:location,...(meta.folder?{kind:'folder'}:{})});
  }
  return {prompt:payload.prompt,attachments};
 }
 async commandError(c,error){
  const opt=c.options||{},source=opt.secureCommand||opt.taskDispatch?.secureTask||opt.groupChat?.encryptedMessage?.secure||opt.secureDisplay;
  const projectId=c.project_id,context=commandErrorContext({id:c.id,sessionId:c.session_id});
  // Reuse the key that decrypted this command; finishing a failed run should
  // not require another network round trip to discover the active room key.
  if(source?.keyId)return seal(await this.ring().key(projectId,source.keyId),[projectId,...context],{error});
  return this.ring().encrypt(projectId,context,{error});
 }
 async commandDisplay(c){
  if(c.options.secureDisplay&&typeof c.options.messagePrivate==='boolean')return;
  const opt=c.options,task=opt.taskDispatch;
  const source=opt.groupChat?.encryptedMessage&&!opt.secureCommand?await this.decode(opt.groupChat.encryptedMessage):await this.ring().decrypt(c.project_id,opt.secureCommand?['command',c.session_id,c.id]:['task',task.batchId,task.key],opt.secureCommand||task.secureTask);
  const prompt=this.bridge.privacyFor(c.session_id).view(c.prompt);
  const previous=opt.secureDisplay?await this.ring().decrypt(c.project_id,['command-display',c.session_id,c.id],opt.secureDisplay):null;
  const secureDisplay=opt.secureDisplay||await this.ring().encrypt(c.project_id,['command-display',c.session_id,c.id],{prompt,...(prompt!==c.prompt?{maskedPreview:maskedSubmissionPreview(source.prompt??source.text??c.prompt)}:{}),files:source.files||[]});
  // The public command endpoint never returns the executable envelope.
  await this.bridge.request(`/api/bridge/commands/${c.id}/display`,'POST',{secureDisplay,messagePrivate:!!previous?.maskedPreview||previous?.prompt==='***'||redactSecrets(source.prompt??source.text??c.prompt)!==(source.prompt??source.text??c.prompt)},true);
 }
 async resolveVisibility(id,queued){
  // Infer only from the original submission, never runtime history: it may
  // already be masked, or contain injected skills with words such as "key".
  const b=this.bridge,key=JSON.stringify([b.store.endpoint,b.store.userId,b.store.device?.id,id,queued?.options?.queueRevision]);
  this.visibilityHints||=new Set();this.visibilityPending||=new Map();
  if(this.visibilityHints.has(key))return;
  if(this.visibilityPending.has(key))return this.visibilityPending.get(key);
  const pending=(async()=>{
   const c=queued||await b.request(`/api/bridge/commands/${id}/display`,'GET',undefined,true);
   if(!c.resolved&&typeof c.options?.messagePrivate!=='boolean'){
    const opt=c.options,task=opt.taskDispatch,msg=opt.groupChat?.encryptedMessage;
    const source=msg&&!opt.secureCommand?await this.ring().decrypt(msg.projectId,[msg.senderId,msg.clientId],msg.secure):await this.ring().decrypt(c.project_id,opt.secureCommand?['command',c.session_id,id]:['task',task.batchId,task.key],opt.secureCommand||task.secureTask);
    const text=source.prompt??source.text;
    if(typeof text!=='string')throw Error('Original submission unavailable');
    const display=opt.secureDisplay?await this.ring().decrypt(c.project_id,['command-display',c.session_id,id],opt.secureDisplay):null;
    await b.request(`/api/bridge/commands/${id}/display`,'POST',{messagePrivate:!!display?.maskedPreview||display?.prompt==='***'||redactSecrets(text)!==text,queueRevision:opt.queueRevision||null},true);
   }
   this.visibilityHints.add(key);if(this.visibilityHints.size>2000)this.visibilityHints.delete(this.visibilityHints.values().next().value);
  })();
  this.visibilityPending.set(key,pending);
  try{await pending;}finally{this.visibilityPending.delete(key);}
 }
 resolveQueuedVisibility(commands){
  for(const c of commands){
   if((this.visibilityPending?.size||0)>=4)break;
   const opt=c.options||{};
   if(typeof opt.messagePrivate==='boolean'||!(opt.secureCommand||opt.taskDispatch?.secureTask||opt.groupChat?.encryptedMessage))continue;
   // Classification is independent of task execution and never delays send/run.
   void this.resolveVisibility(c.id,c).catch(()=>{});
  }
 }
 async event(sessionId,id,payload){const m=this.bridge.mappings[sessionId];if(!m?.encryptedChat)return payload;const projectId=m.groupChat.projectId;return {kind:'encrypted-chat-event',commandId:payload.commandId||submissionCommandId(payload.text||payload.prompt),encryptedRole:payload.role,encryptedKind:payload.kind,itemId:payload.id,turnId:payload.turnId,...(payload.kind==='fragment'?{fragment:{group:payload.group,index:payload.index,total:payload.total}}:{}),projectId,sessionId,id,secureEvent:await this.ring().encrypt(projectId,['event',sessionId,id],payload)};}
 async history(request,page){const m=this.bridge.mappings[request.sessionId];if(!m?.encryptedChat)return page;
  // Legacy classification must not delay this page. Unknown input remains masked
  // by the server until the persisted field arrives; later reads use that field.
  void Promise.all(page.items.filter(item=>item.role==='user').map(async item=>{
   const id=item.commandId||submissionCommandId(item.text);if(!id)return;
   try{await this.resolveVisibility(id);}catch{/* Legacy/offline servers keep the conservative default. */}
  }));return {...page,outputs:(page.outputs||[]).filter(f=>f.secureOutput),items:await Promise.all(page.items.map(item=>this.event(request.sessionId,randomUUID(),item)))};}
}
