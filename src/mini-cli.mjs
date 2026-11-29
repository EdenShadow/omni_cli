import fs from 'node:fs';
import path from 'node:path';
import {homedir} from 'node:os';
import {loadState,lock} from './state.mjs';
import {login} from './login.mjs';
import {accountRequest} from './account-request.mjs';
import {chatCommand,chatHelp} from './chat-command.mjs';
import {catalogCommand} from './catalog-command.mjs';
const version=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url))).version;
const help=`Omni Mini ${version} · Team chat client

omni-mini setup | login                        Sign in without binding a device or installing runtimes
omni-mini projects                             List your projects
omni-mini agents list PROJECT [--query TEXT]   Find agents you can mention and read their notes
omni-mini agents watch PROJECT                 Watch for directory changes
omni-mini chat list PROJECT                    Read team messages
omni-mini chat send PROJECT --session SESSION --text "Review the draft" --wait
omni-mini chat watch PROJECT [--after SEQ]     Follow new messages
omni-mini chat wait PROJECT MESSAGE            Wait for a task result
omni-mini status | logout

Run omni-mini chat --help for retry IDs, timeouts, @Bot and encryption.
Mentioned tasks run on the target device while it is online.
Requires Node.js 24+ and has no third-party npm dependencies. Set OMNI_MINI_HOME to use a separate configuration directory.
`;
export async function main(args){
 const [command='help',...rest]=args;
 if(['help','--help','-h'].includes(command)){console.log(help);return;}
 if(['version','--version'].includes(command)){console.log(version);return;}
 if(!['setup','login','logout','status','projects','agents','chat'].includes(command))throw Error('Mini only supports public chat and agent discovery; run omni-mini --help');
 if(command==='agents'&&(!rest.length||rest.includes('--help')||rest.includes('-h'))){
   console.log('omni-mini agents list PROJECT [--query TEXT] [--device UUID]\nomni-mini agents watch PROJECT [--query TEXT] [--device UUID] [--timeout SECONDS]\nList agents and their notes, or watch for directory changes.');return;
 }
 if(command==='chat'&&(!rest.length||rest.includes('--help')||rest.includes('-h'))){
   console.log(chatHelp.replaceAll('omni chat','omni-mini chat'));return;
 }
 if(command==='agents'&&!['list','watch','--help','-h'].includes(rest[0]))throw Error('Mini supports agents list/watch only');
 if(!['agents','chat'].includes(command)&&rest.length)throw Error('Unexpected argument');
 const state=loadState(process.env.OMNI_MINI_HOME||path.join(homedir(),'.omni-mini'));
 if(command==='chat')return chatCommand(state,rest);
 if(command==='agents')return catalogCommand(state,'agents',rest);
 if(command==='status'){console.log(JSON.stringify({mode:'mini',server:state.store.endpoint,username:state.store.username||null,signedIn:!!state.store.token,stateDirectory:state.directory}));return;}
 if(command==='projects'){const result=await accountRequest(state)('/api/me');console.log(JSON.stringify(result.projects.map(({id,name})=>({id,name}))));return;}
 const release=lock(state.directory);
 try{
  if(command==='logout'){
   const {installation,machineKey,endpoint}=state.store;
   for(const k of Object.keys(state.store))delete state.store[k];
   Object.assign(state.store,{installation,machineKey,endpoint});state.save();console.log('Signed out');return;
  }
  await login(state);console.log('Mini is ready. Run omni-mini projects to list projects, then omni-mini agents list PROJECT to find agents you can mention.');
 }finally{release();}
}
