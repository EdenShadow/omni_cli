import {createRequest,DEFAULT_ENDPOINT,endpoint} from './api.mjs';
import {ask,password} from './prompts.mjs';
export async function login(state){
  const {store,save}=state;
  const proposed=endpoint(process.env.OMNI_SERVER_URL||store.endpoint||DEFAULT_ENDPOINT);
  if(store.token&&store.endpoint!==proposed)throw Error('Log out before changing servers');
  store.endpoint=proposed;
  console.log('\n  Omni · Sign in\n');
  console.log('Server: '+store.endpoint);
  const username=await ask('Wanwu username');
  let secret=await password();
  let result;try{result=await createRequest(store)('/api/auth/login','POST',{username,password:secret,client:'cli',installation:store.installation,machineKey:store.machineKey});}finally{secret='';}
  if(store.userId&&store.userId!==result.user.id)throw Error('Log out before switching accounts');
  store.token=result.token;store.userId=result.user.id;store.username=result.user.username||username;
  if(result.deviceBinding){store.installation=result.deviceBinding.installation||store.installation;store.device=result.deviceBinding.device;store.deviceToken=result.deviceBinding.deviceToken;}
  save();console.log('Signed in: '+store.username);
}
