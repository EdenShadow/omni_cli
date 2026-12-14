import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {installCliNetwork} from '../src/network.mjs';
import {createRequest} from '../src/api.mjs';

test('configured endpoint uses direct, falls back on refusal, respects NO_PROXY', {timeout:10000}, async t=>{
  const listen=async server=>{
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>server.close());
    return 'http://127.0.0.1:'+server.address().port;
  };
  const origin=createServer((req,res)=>res.end('{"direct":true}'));
  const endpoint=await listen(origin);
  let tunnels=0;
  const proxy=createServer();
  proxy.on('connect',(req,socket)=>{
    tunnels++;
    assert.equal(req.url,new URL(endpoint).host);
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.once('data',()=>socket.end('HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 14\r\n\r\n{"proxy":true}'));
  });
  const address=await listen(proxy);
  const old=process.env;
  process.env={...old,http_proxy:address,HTTP_PROXY:address,no_proxy:'',NO_PROXY:'',npm_config_no_proxy:'',npm_config_http_proxy:''};
  t.after(()=>{process.env=old;});
  const close=installCliNetwork();
  t.after(close);
  const request=createRequest({endpoint});
  const path='/api/sessions/one/history';
  assert.deepEqual(await request(path),{direct:true});
  assert.equal(tunnels,0);
  origin.closeAllConnections();
  await new Promise(resolve=>origin.close(resolve));
  assert.deepEqual(await request(path),{proxy:true});
  process.env.no_proxy='127.0.0.1';
  await assert.rejects(request(path));
  assert.equal(tunnels,1);
});
