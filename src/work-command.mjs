import {englishDiagnostic} from './diagnostics.mjs';
import {createInterface} from 'node:readline';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {accountRequest} from './account-request.mjs';
import {loadState} from './state.mjs';
import {uuid} from './chat.mjs';

const help = `omni work roster <project-id>
omni work dispatch --project <project-id> --input plan.json --request UUID
omni work status --project <project-id> --request UUID
The roster groups devices by project workstation and lists device copies, mention names, sessions, runtimes and notes.
Dispatch and status use the active Wanwu session permissions. You can also supply --scope or --context.`;
export async function workCommand([action,...args]) {
  if (!action || action==='--help' || action==='-h' || args.includes('--help')) {console.log(help);return;}
  if (action==='roster') {
    if(args.length!==1)throw Error(help);
    const project=uuid(args[0],'Project ID');
    const result=await accountRequest(loadState())(`/api/projects/${project}/work-roster`);
    console.log(JSON.stringify(result,null,2));return;
  }
  if(!['dispatch','status'].includes(action))throw Error(help);
  const script=fileURLToPath(new URL('../bundled-skills/wanwu-skills-sync/scripts/sync.mjs',import.meta.url));
  const child=spawn(process.execPath,[script,'work-'+action,...args],{stdio:['inherit','inherit','pipe']});
  const diagnostics=createInterface({input:child.stderr,crlfDelay:Infinity});
  diagnostics.on('line',line=>console.error(englishDiagnostic(line)));
  process.exitCode=await new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('close',code=>resolve(code??1));
  });
}
