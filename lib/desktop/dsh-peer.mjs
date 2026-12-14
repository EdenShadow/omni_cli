// A user-enabled Harness plugin advertises its own loopback endpoint. Each
// process generates its own key. No native Gateway credentials are used.
import tls from 'node:tls';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {homedir} from 'node:os';
import path from 'node:path';
import {mkdirSync,lstatSync,readFileSync,writeFileSync,readdirSync,unlinkSync,realpathSync} from 'node:fs';
import {createInterface} from 'node:readline';

const identity='wanwu-dsh-v1';
const tlsOptions={minVersion:'TLSv1.2',maxVersion:'TLSv1.2',ciphers:'ECDHE-PSK-CHACHA20-POLY1305'};

function directory(home,userHome=homedir()){
  const store=realpathSync(home);
  const scope=createHash('sha256').update(process.platform==='win32'?store.toLowerCase():store).digest('hex');
  return path.join(userHome,'.wanwu','harness-peers',scope);
}
function isPrivate(file,kind){
  const stat=lstatSync(file);
  return stat[kind]()&&(process.platform==='win32'||(stat.uid===process.getuid()&&(stat.mode&0o077)===0));
}

export function listenDshPeer(home,attach){
  const dir=directory(home), key=randomBytes(32),file=path.join(dir,randomUUID()+'.json');
  mkdirSync(dir,{recursive:true,mode:0o700});
  if(!isPrivate(dir,'isDirectory'))throw Error('Harness sharing requires a private user directory');
  const clients=new Set();
  let disposed=false;
  const server=tls.createServer({...tlsOptions,handshakeTimeout:2500,pskCallback:(_socket,id)=>id===identity?key:null},socket=>{
    clients.add(socket);
    socket.once('close',()=>clients.delete(socket));
    socket.on('error',()=>socket.destroy());
    socket.setTimeout(2500,()=>socket.destroy());
    const lines=createInterface({input:socket});
    lines.on('error',()=>socket.destroy());
    lines.once('line',async line=>{
      let id,observe;
      try{({sessionId:id,observe}=JSON.parse(line));}catch{}
      if(typeof id!=='string'||!id||id.length>200)return socket.destroy();
      socket.setTimeout(0);
      const send=value=>{if(!socket.destroyed)socket.write(JSON.stringify(value)+'\n');};
      try{
        const result=await attach(id,lines,send,()=>socket.destroy(),observe===true);
        if(result!==true){socket.end(JSON.stringify({peer:false,busy:result==='busy'})+'\n');return;}
        send({peer:true,observe:observe===true});
      }catch{socket.destroy();}
    });
  });
  server.on('error',()=>server.close());
  server.listen(0,'127.0.0.1',()=>{
    if(disposed)return;
    try{writeFileSync(file,JSON.stringify({pid:process.pid,port:server.address().port,key:key.toString('hex')}),{flag:'wx',mode:0o600});}
    catch{server.close();}
  });
  return ()=>{
    disposed=true;
    try{unlinkSync(file);}catch{}
    for(const socket of clients)socket.destroy();
    server.close();
  };
}

export async function connectDshPeer(home,sessionId,signal,receive,lost,userHome,{onBusy,observe=false}={}){
  let dir,files;
  try{dir=directory(home,userHome);if(!isPrivate(dir,'isDirectory'))return;files=readdirSync(dir);}catch{return;}
  for(const name of files){
    signal.throwIfAborted();
    if(!/^[0-9a-f-]{36}\.json$/.test(name))continue;
    let entry;
    try{
      const file=path.join(dir,name);if(!isPrivate(file,'isFile'))continue;
      entry=JSON.parse(readFileSync(file,'utf8'));
      if(!Number.isInteger(entry.port)||entry.port<1||entry.port>65535||!/^[a-f0-9]{64}$/.test(entry.key)||!Number.isInteger(entry.pid)||entry.pid<=0)continue;
      try{process.kill(entry.pid,0);}catch(error){if(error.code==='ESRCH')unlinkSync(file);continue;}
    }catch{continue;}
    const socket=await new Promise(resolve=>{
      // Only the specified PSK suite is offered: the TLS handshake authenticates
      // both peers by the per-instance key, without an X.509 certificate.
      const client=tls.connect({...tlsOptions,host:'127.0.0.1',port:entry.port,rejectUnauthorized:false,
        pskCallback:()=>({identity,psk:Buffer.from(entry.key,'hex')})});
      let accepted=false;
      const abort=()=>client.destroy();
      signal.addEventListener('abort',abort,{once:true});
      const timer=setTimeout(abort,2500);
      client.once('secureConnect',()=>client.write(JSON.stringify({sessionId,observe})+'\n'));
      client.on('error',abort);
      client.once('close',()=>{
        clearTimeout(timer);signal.removeEventListener('abort',abort);
        if(accepted)lost(client);
        resolve(null);
      });
      const lines=createInterface({input:client});
      lines.on('error',abort);
      lines.on('line',line=>{
        let data;try{data=JSON.parse(line);}catch{return abort();}
        if(accepted){receive(data);return;}
        if(data.peer!==true){if(data.busy===true)onBusy?.();return abort();}
        if(observe&&data.observe!==true)return abort();
        clearTimeout(timer);signal.removeEventListener('abort',abort);
        accepted=true;resolve(client);
      });
    });
    if(signal.aborted){socket?.destroy();signal.throwIfAborted();}
    if(socket)return socket;
  }
}
