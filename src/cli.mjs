import {folderPickerAccess,setFolderPickerAccess} from './folder-access.mjs';
import {englishDiagnostic} from './diagnostics.mjs';
import {PROVIDERS} from '../lib/shared/providers.mjs';
import {clearAntigravitySessionGrants} from '../lib/desktop/approvals.mjs';
import {dshSharingSettings,dshSharingHealth} from '../lib/desktop/dsh-sharing-settings.mjs';
import {workCommand} from './work-command.mjs';
import {nasCommand} from './nas-command.mjs';
import {login} from './login.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {hostname} from 'node:os';
import {loadState,lock} from './state.mjs';
import {createRequest,DEFAULT_ENDPOINT,endpoint} from './api.mjs';
import {canvasCommand} from './canvas-command.mjs';
import {projectAccess, projectAccessHelp} from './project-access.mjs';
import {accountRequest,startAccountRenewal} from './account-request.mjs';
import {catalogCommand} from './catalog-command.mjs';
import {chatCommand} from './chat-command.mjs';
import {runtimeOrderCommand,runtimeOrderHelp} from './runtime-order.mjs';
import {ask,password} from './prompts.mjs';
import {client,detectRuntimes,bootstrap,importAll} from './client.mjs';

const {version}=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));
const help=`Omni CLI ${version}

omni setup                        Sign in, bind a device, select a project and start
omni login                        Sign in with your username and password
omni bind                         Select AI runtimes, install default skills and bind this device
omni nas bind <project-id>        Use this device as a NAS host without an AI runtime
omni nas status <project-id>      Show the NAS port, address and status
omni start                        Run in the foreground (Ctrl+C to stop)
omni status                       Show the current account and device
omni runtimes                     Detect Codex, Claude Code, Antigravity, Cursor and DeepSeek Harness
omni runtimes harness-sharing [status|refresh|enable|disable]  Share conversations with the local Harness desktop app
omni runtimes order               Show @Bot runtime priority (use order --help to change it)
omni projects                     List your projects and their IDs
omni projects --help              List project members, computers and manage per-member device access
omni projects join <code>         Join a team using a project ID or invite code
omni join <project-id>            Add this device to a project you have joined
omni import <project-id> [provider]  Import existing sessions from the runtime
omni skills sync                  Check for team skill updates and sync them
omni access                       Configure file access and AI command approvals
omni chat --help                  Send team messages, assign @Bot tasks and follow replies
omni agents --help                List or watch agents you can mention and their notes
omni sessions --help              Find sessions, edit names and notes, and set model preferences
omni canvas --help                Lock or unlock automatic personal sessions for a canvas
omni discover <project-id>        Discover agents, canvases and team skills
omni work --help                  Find sessions by device, notes or runtime, assign work and track progress
omni logout                       Clear CLI credentials and keep local files and skills

OMNI_HOME sets the configuration directory. OMNI_SERVER_URL sets the HTTPS server.
WANWU_CODEX_PATH, WANWU_CLAUDE_PATH and WANWU_DSH_PATH override runtime executable paths.
Requires Node.js 24+. To bind an AI device, install and sign in to at least one supported runtime.
Keep the device online to receive sessions, team chat tasks and skill updates.
`;
const print=value=>console.log(JSON.stringify(value,null,2));
const checkId=id=>{if(!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id||''))throw Error('Provide a project UUID from omni projects');return id;};
function logged(store){if(!store.token)throw Error('Sign in first with omni login');}
function bound(store){logged(store);if(!store.deviceToken)throw Error('Bind a device first with omni bind');}
function notifier(){let last='';return e=>{
  let line;
  if(e.type==='bridge-status')line=e.online?'Device connected':'Connection lost. Reconnecting automatically';
  if(e.type==='device-skills')line='Skills: '+e.status+(e.error?' · '+englishDiagnostic(e.error):'');
  if(e.type==='command-stage')line=new Date().toISOString()+' Task '+e.commandId+' · '+e.stage;
  if(e.type==='runtime-approval')line='A task needs approval in Wanwu';
  if(line&&line!==last){console.log(line);last=line;}
};}
export async function access(state, providers=PROVIDERS, prompt=ask){
  const {store,save}=state;logged(store);
  const account=JSON.stringify([store.endpoint||'',store.userId]);
  const saved=store.creationPermissions?.[account]||{};
  const allow=providers.filter(provider=>saved[provider]!==false).length;
  const defaultPermission=allow===providers.length?'2':allow===0?'1':'0';
  const currentScope=folderPickerAccess(store)==='all'?'2':'1';
  console.log('File access is limited to what your operating system account can access.');
  const scope=await prompt('Project members’ folder picker: 1 = imported project folders only, 2 = folders accessible to your OS account',currentScope);
  if(!['1','2'].includes(scope))throw Error('Choose 1 or 2');
  const savedSharing=store.fileAccessByUser?.[store.userId]==='all'?'2':'1';
  const sharing=await prompt('Team file sharing for attachments and dispatch: 1 = imported project folders only, 2 = all accessible folders',savedSharing);
  if(!['1','2'].includes(sharing))throw Error('Choose 1 or 2');
  const choices=defaultPermission==='0'?'0 = keep per-runtime settings, ':'';
  const resetHint=providers.includes('antigravity')&&store.antigravitySessionGrants?.[account]?' (also clears remembered Antigravity approvals)':'';
  const permission=await prompt('AI command execution: '+choices+'1 = ask when approval is needed'+resetHint+', 2 = allow full execution as your OS user',defaultPermission);
  if(!['1','2'].includes(permission)&&!(permission==='0'&&defaultPermission==='0'))throw Error('Invalid command execution setting');
  setFolderPickerAccess(store,scope==='2'?'all':'imported');
  store.fileAccessByUser={...store.fileAccessByUser,[store.userId]:sharing==='2'?'all':'imported'};
  if(permission!=='0'){
    const changes=Object.fromEntries(providers.map(provider=>[provider,permission==='2']));
    store.creationPermissions={...store.creationPermissions,[account]:{...saved,...changes}};
    if(permission==='1'&&providers.includes('antigravity'))clearAntigravitySessionGrants(store,account);
  }
  save();
}
async function bind(state){
  logged(state.store);
  const found=detectRuntimes().filter(r=>r.available);
  if(!found.length)throw Error('No supported AI runtime found. Install and sign in to Codex, Claude Code, Antigravity, Cursor or DeepSeek Harness.');
  console.log('Detected: '+found.map(r=>r.provider).join(', '));
  const selected=(await ask('Runtimes to bind (comma-separated)',found.map(r=>r.provider).join(','))).split(',').map(s=>s.trim());
  if(!selected.length||selected.some(p=>!found.some(r=>r.provider===p)))throw Error('Selected runtime is unavailable');
  state.store.deviceName=await ask('Device name',state.store.deviceName||hostname()+' CLI');
  const folder=path.resolve(await ask('Team task folder',state.store.workspace||path.join(state.directory,'projects')));
  fs.mkdirSync(folder,{recursive:true,mode:0o700});fs.accessSync(folder,fs.constants.R_OK|fs.constants.W_OK);state.store.workspace=fs.realpathSync(folder);
  await access(state,[...new Set(selected)]);
  console.log('Installing default skills for the selected runtimes. Existing local skills will be kept.');
  const bridge=client(state,notifier());
  try{const device=await bridge.bind([...new Set(selected)]);console.log('Bound device: '+device.name+' · '+device.id);}finally{bridge.stop();}
}
async function chooseProject(state){
  const result=await createRequest(state.store)('/api/me');
  for(const [i,p] of result.projects.entries())console.log(`${i+1}. ${p.name} (${p.id})`);
  if(!result.projects.length){console.log('You can add this device to a project in Wanwu later.');return;}
  const choice=await ask('Project number (0 to add later)','0');if(choice==='0')return;
  const project=result.projects[Number(choice)-1];if(!project)throw Error('Invalid project');
  await createRequest(state.store)(`/api/projects/${project.id}/devices`,'POST',{deviceId:state.store.device.id});
  const mode=await ask('Session setup: 1 = use the default workspace, 2 = import all existing sessions','1');
  if(!['1','2'].includes(mode))throw Error('Choose 1 or 2');
  if(mode==='2'){
    const bridge=client(state,notifier());
    try{print(await importAll(bridge,project.id,state.store.device.runtimes));}finally{bridge.stop();}
  }
}
async function run(state,once=false){
  bound(state.store);bootstrap(state.store.device.runtimes);
  if(!once&&state.store.device.runtimes.includes('dsh')){
    try{
      const sharing=dshSharingSettings('maintain');
      if(sharing.updated)console.error('Harness sharing plugin updated. If Harness is open, restart it after the current task.');
      else if(sharing.plugin==='unmanaged')console.error('Kept the existing Harness sharing plugin. Run omni runtimes harness-sharing status to check it.');
    }catch{console.error('Could not update Harness sharing. Run omni runtimes harness-sharing refresh to retry.');}
  }
  const stopped=Promise.withResolvers();
  const notify=notifier();
  let updateError;
  const bridge=client(state,event=>{if(!updateError)notify(event);},error=>{
    updateError=error;
    stopped.resolve();
  });
  if(once){
    // A maintenance command must not claim queued AI work while syncing skills.
    bridge.pump=async()=>{};bridge.workbench.pump=async()=>{};bridge.scheduler.tick=async()=>{};
  }
  const stopRenewal=once?null:startAccountRenewal(state,bridge);
  const stop=()=>stopped.resolve();
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  try{
    await bridge.start().catch(e=>{if(once||updateError)throw e;console.log('Connection unavailable. Pending tasks are saved. Reconnecting automatically.');});
    if(once){
      const deadline=Date.now()+1800000;
      while(!bridge.skillUpdates.available){
        await bridge.skillUpdates.tick();
        if(bridge.skillUpdates.state.status==='error')throw Error(bridge.skillUpdates.state.error);
        if(Date.now()>deadline)throw Error('Skill sync timed out; run omni start to retry');
        const finished=await Promise.race([stopped.promise.then(()=>true),new Promise(r=>setTimeout(()=>r(false),250))]);
        if(finished){if(updateError)throw updateError;return;}
      }
      console.log('Team skills synchronized');return;
    }
    console.log('Omni CLI is online and ready for project work and team chat mentions. Press Ctrl+C to stop.');
    await stopped.promise;
    if(updateError)throw updateError;
  }finally{stopRenewal?.();bridge.stopped=true;bridge.stop();process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
}
export async function main(args){
  const command=args[0]||'help';
  if(['help','--help','-h'].includes(command)){console.log(help);return;}
  if(['--version','version'].includes(command)){console.log(version);return;}
  if(command==='runtimes'){
    if(args[1]==='harness-sharing'){
      const help='omni runtimes harness-sharing [status|refresh|enable|disable]\nQuit DeepSeek Harness after its current task before changing this setting, then reopen it.';
      const action=args[2]||'status';
      if(['--help','-h'].includes(action)){console.log(help);return;}
      if(args.length>3||!['status','refresh','enable','disable'].includes(action))throw Error(help);
      if(action==='status')print(await dshSharingHealth());
      else if(action==='refresh')print(dshSharingSettings('maintain'));
      else print(dshSharingSettings(action));
      return;
    }
    if(args.length===1){print(detectRuntimes());return;}
    if(args[1]==='--help'||args[1]==='order'&&['--help','-h'].includes(args[2])){console.log(runtimeOrderHelp);return;}
    if(args[1]!=='order')throw Error(runtimeOrderHelp);
    print(runtimeOrderCommand(loadState(),args.slice(2)));return;
  }
  if(command==='work')return workCommand(args.slice(1));
  if(command==='canvas')return canvasCommand(loadState(),args.slice(1));
  const allowed=['nas','setup','login','bind','start','status','projects','join','import','skills','access','logout','chat','agents','sessions','discover'];
  if(!allowed.includes(command))throw Error('Unknown command. Run omni --help');
  const state=loadState(),{store,save}=state;
  if(command==='status'){print({server:store.endpoint||DEFAULT_ENDPOINT,username:store.username||null,device:store.device?{id:store.device.id,name:store.device.name,runtimes:store.device.runtimes}:null,configured:!!store.deviceToken,folder:store.workspace,stateDirectory:state.directory});return;}
  if(['agents','sessions','discover'].includes(command))return await catalogCommand(state,command,args.slice(1));
  if(command==='chat')return await chatCommand(state,args.slice(1));
  if(command==='projects'){
    if(args.slice(1).some(arg=>arg==='--help'||arg==='-h')){console.log('omni projects\nomni projects join <code>\n'+projectAccessHelp);return;}
    if(['members','devices','device-access'].includes(args[1])){
      print(await projectAccess(accountRequest(state),args.slice(1)));return;
    }
    logged(store);const request=createRequest(store);
    if(args[1]==='join'&&args.length===3){
      const code=args[2].trim();if(!code||code.length>200)throw Error('Invalid project ID / invite code');
      const p=await request('/api/projects/join','POST',{code});
      print(p.status==='pending'?{status:p.status,requestId:p.requestId}:{id:p.id,name:p.name});return;
    }
    if(args.length!==1)throw Error('Use omni projects or omni projects join <code>');
    const r=await request('/api/me');print(r.projects.map(({id,name})=>({id,name})));return;
  }
  if(command==='nas'){
    if(args.length!==3 || !['bind','status'].includes(args[1]))throw Error('Use omni nas bind <project-id> or omni nas status <project-id>');
    logged(store);
    const project=checkId(args[2]);
    if(args[1]==='status'){print(await nasCommand(state,'status',project));return;}
    const release=lock(state.directory);
    try{print(await nasCommand(state,'bind',project));}finally{release();}
    return;
  }
  const unlock=lock(state.directory);
  try{
    if(command==='login')return await login(state);
    if(command==='setup'){if(!store.token)await login(state);await bind(state);await chooseProject(state);return await run(state);}
    if(command==='bind')return await bind(state);
    if(command==='access')return await access(state);
    if(command==='logout'){
      if((store.outbox||[]).length||Object.keys(store.pendingFinish||{}).length)throw Error('Task results are waiting to sync. Run omni start before signing out.');
      const keep={installation:store.installation,machineKey:store.machineKey,endpoint:store.endpoint};
      for(const key of Object.keys(store))delete store[key];Object.assign(store,keep);save();console.log('Signed out');return;
    }
    logged(store);
    bound(store);
    if(command==='start')return await run(state);
    if(command==='skills'&&args[1]==='sync')return await run(state,true);
    if(command==='join'){await createRequest(store)(`/api/projects/${checkId(args[1])}/devices`,'POST',{deviceId:store.device.id});console.log('Device added to project');return;}
    if(command==='import'){
      const project=checkId(args[1]),providers=args[2]?[args[2]]:store.device.runtimes;
      if(providers.some(p=>!store.device.runtimes.includes(p)))throw Error('Runtime is not bound');
      const bridge=client(state,notifier());try{print(await importAll(bridge,project,providers));}finally{bridge.stop();}return;
    }
    throw Error('Unknown command. Run omni --help');
  }finally{unlock();}
}
