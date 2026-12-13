import test from 'node:test';
import assert from 'node:assert/strict';
import {checkPageAssets} from '../bundled-skills/wanwu-canvas/scripts/page-assets.mjs';

const inspect=(files,mode)=>checkPageAssets(files.map(([path])=>({path})),files.map(([,body])=>({
  size:Buffer.byteLength(body),file:{readFile:async()=>body}
})),mode);

test('publish budgets external media and embedded media across the manifest',async()=>{
  const large='A'.repeat(65536);
  for (const file of [['slide.webp',large],['model.glb',large],['deck.pptx',large],
    ['deck.js','const img="data:image/jpeg;base64,'+large+'"'],['slides.json',JSON.stringify({image:large})]]) {
    await assert.rejects(inspect([file]),/attach/);
  }
  await assert.rejects(inspect(Array.from({length:8},(_,i)=>[i+'.css','a{background:url(data:image/png;base64,'+'A'.repeat(32768)+')}'])),/attach/);
  await inspect([['index.html','<h1>小预览</h1>'],['preview.webp','p'.repeat(8192)],['app.js','function init(){}\n'.repeat(6000)]]);
  await inspect([['slides.png',large]],'embedded');
  await assert.rejects(inspect([['auth.json','{}']],'embedded'),/credential/);
});

test('assetDelivery adds an old-client fallback only to tagged documents and leaves embedded HTML untouched',async()=>{
  const {runInNewContext}=await import('node:vm');
  const html='<html><body><img loading="lazy" data-wanwu-src="./tile.webp"></body></html>';
  const files=[['index.html',html],['tile.webp','preview'],['old.html','<img src="old.webp">']];
  const updated=await inspect(files);
  assert.equal(updated.size,1);
  const output=updated.get(0).toString();
  assert.equal((await inspect([['index.html',output]])).size,0);
  assert.equal((await inspect(files,'embedded')).size,0);
  const code=output.match(/<script data-ww-asset-fallback>(.*?)<\/script>/s)[1];
  const img=(path,src,hasSet=false)=>({src,getAttribute:k=>k==='src'?src:path,hasAttribute:()=>hasSet});
  const images=[img('./tile.webp'),img('https://assets.invalid/t.png'),img('../x'),img('/root'),img('x','kept'),img('x',null,true),img('tile.webp','data:,')];
  const document={querySelectorAll:()=>images};
  runInNewContext(code,{document,Wanwu:{files:{autoRecover:true}}});
  assert.equal(images[0].src,undefined);
  runInNewContext(code,{document});
  assert.deepEqual(images.map(i=>i.src),['./tile.webp',undefined,undefined,undefined,'kept',null,'tile.webp']);
  assert.equal(images[0].loading,'lazy');
});
