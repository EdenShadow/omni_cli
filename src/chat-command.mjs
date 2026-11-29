import fs from 'node:fs';
import {parseArgs} from 'node:util';
import {randomUUID} from 'node:crypto';
import {accountRequest} from './account-request.mjs';
import {chatStore} from './chat-store.mjs';
import {createChat,uuid,integer} from './chat.mjs';

export const chatHelp=`Team chat (signed-in account)
  omni chat list <project-id> [--limit 100] [--before seq | --after seq]
  omni chat send <project-id> --text "@Bot organize this project" [--id UUID]
  omni chat send <project-id> --text-file request.txt [--bot | --session UUID] [--reply-to message-id]
      [--bot-mode continue|new] [--locale zh|en] [--wait] [--timeout 300]
  omni chat watch <project-id> [--after seq] [--timeout seconds]
  omni chat wait <project-id> <server-message-id> [--timeout 300]

list and send print JSON. watch and wait print one JSON object per line. By default, watch follows new messages.
Bot status messages default to English. Use --locale zh for Chinese.
Messages are encrypted. Use --session to assign work by ID with the latest mention name.
Mention a unique @session in your message to assign work. If names overlap, use --session. Choose either a session or @Bot.
For your first message, an unlocked team client may need to be online to share the encryption key.
Use --wait to wait for the bot. A timeout exits with code 2 while the task continues on the server.
Chat commands can run alongside omni start. No local AI device binding is required.
`;
const definitions={
  text:{type:'string'},'text-file':{type:'string'},id:{type:'string'},'reply-to':{type:'string'},bot:{type:'boolean'},session:{type:'string'},'bot-mode':{type:'string'},locale:{type:'string'},wait:{type:'boolean'},timeout:{type:'string'},limit:{type:'string'},after:{type:'string'},before:{type:'string'},help:{type:'boolean',short:'h'},
};
const allowed={send:['text','text-file','id','reply-to','bot','session','bot-mode','locale','wait','timeout'],list:['limit','after','before','timeout'],watch:['after','timeout'],wait:['timeout']};
export async function chatCommand(state,args){
  if(!args.length||args.includes('--help')||args.includes('-h')){console.log(chatHelp);return;}
  const {values:v,positionals}=parseArgs({args,options:definitions,allowPositionals:true,strict:true});
  const [action,project,id]=positionals;
  if(!allowed[action]||positionals.length!==(action==='wait'?3:2))throw Error('Invalid chat command. Run omni chat --help');
  for(const option of Object.keys(v))if(!allowed[action].includes(option))throw Error(`--${option} is not supported by chat ${action}`);
  uuid(project,'Project ID');
  if(!state.store.token||!state.store.userId)throw Error('Sign in first using the login command');
  const seconds=v.timeout===undefined?(action==='watch'?0:action==='wait'||v.wait?300:90):integer(v.timeout,'timeout',0,86400);
  if(seconds===0&&action!=='watch')throw Error('Only watch supports --timeout 0');
  const controller=new AbortController();let timedOut=false;
  const timer=seconds?setTimeout(()=>{timedOut=true;controller.abort();},seconds*1000):null;
  const stop=()=>controller.abort();process.once('SIGINT',stop);process.once('SIGTERM',stop);
  const emit=value=>console.log(JSON.stringify(value));
  try{
    const request=accountRequest(state,controller.signal);
    const chat=createChat({request,storage:chatStore(state,request,controller.signal),userId:state.store.userId,signal:controller.signal,emit});
    if(action==='list'){emit(await chat.list(project,v));return;}
    if(action==='send'){
      if((v.text!==undefined)===(v['text-file']!==undefined))throw Error('Provide exactly one of --text or --text-file');
      if(v['text-file']&&fs.statSync(v['text-file']).size>16000)throw Error('Text file exceeds 16000 bytes');
      const text=v.text??fs.readFileSync(v['text-file'],'utf8'),requestId=v.id||randomUUID();
      uuid(requestId,'Request ID');
      console.error(`Request ID: ${requestId} (retry with identical content and --id if delivery is uncertain)`);
      const result=await chat.send(project,{text,id:requestId,replyTo:v['reply-to'],bot:v.bot,sessionId:v.session,requireBot:v.wait,botMode:v['bot-mode'],locale:v.locale});
      emit(result);
      if(v.wait){
        const status=await chat.wait(project,result.id);if(status!=='done')process.exitCode=1;
      }
      return;
    }
    if(action==='watch')return await chat.watch(project,v);
    const status=await chat.wait(project,id);if(status!=='done')process.exitCode=1;
  }catch(e){
    if(controller.signal.aborted){emit({type:timedOut?'timeout':'stopped',message:'Only local waiting stopped; a sent server task is not cancelled.'});process.exitCode=timedOut?2:130;return;}
    throw e;
  }finally{clearTimeout(timer);process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
}
