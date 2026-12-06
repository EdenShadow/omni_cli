import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {homedir} from 'node:os';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {cursorQuota} from './runtime-quota.mjs';

// Use only the current Cursor CLI login. An OS-managed credential that is not
// available to this process is left to Cursor; opening a picker must not prompt.
const exec=promisify(execFile);
const keychainItem=['find-generic-password','-s','cursor-access-token','-a','cursor-user'];
async function cliLogin() {
  if(process.env.CURSOR_API_KEY)return process.env.CURSOR_API_KEY;
  const dir=process.platform==='darwin'?path.join(homedir(),'.cursor'):process.platform==='win32'?path.join(process.env.APPDATA||path.join(homedir(),'AppData','Roaming'),'Cursor'):path.join(process.env.XDG_CONFIG_HOME||path.join(homedir(),'.config'),'cursor');
  try{return JSON.parse(await readFile(path.join(dir,'auth.json'),'utf8')).accessToken;}catch{return undefined;}
}
export async function readCursorQuota(interactive=false) {
  let token=await cliLogin();
  if(!token&&process.platform==='darwin'){
    if(!interactive){
      // Metadata only. Request the protected value only after the owner clicks.
      const exists=await exec('/usr/bin/security',keychainItem,{timeout:2000}).then(()=>true,()=>false);
      return exists?{requiresKeychain:true}:[];
    }
    try{token=(await exec('/usr/bin/security',[...keychainItem,'-w'],{timeout:15000,maxBuffer:32768})).stdout.trim();}
    catch{throw Error('Quota unavailable');}
  }
  if(!token)return [];
  const response=await fetch('https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage',{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Connect-Protocol-Version':'1'},
    body:'{}',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),
  });
  if(!response.ok){await response.body?.cancel();throw Error('Quota unavailable');}
  return cursorQuota(await response.json());
}
