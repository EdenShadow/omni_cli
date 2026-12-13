import test from 'node:test';
import assert from 'node:assert/strict';
import {cdnReference, saveAssetSource, resolveAssetSource, bindAssetImage} from '../bundled-skills/wanwu-canvas/assets/asset-source.mjs';

test('stable URLs retain their exact rendition and version, while temporary URLs require a refreshable source', async () => {
  const url = 'https://images.invalid/deck%202.webp?w=800&v=23&v=24#slide';
  assert.deepEqual(await saveAssetSource(url), {url});
  assert.equal(await resolveAssetSource({url}), url);
  for (const value of ['blob:example', 'http://media.invalid/a', 'https://user:pw@media.invalid/a',
    'https://media.invalid/api/canvas-content/id/page', 'https://media.invalid/a?X-Amz-Signature=example',
    'https://media.invalid/a?Expires=123', 'https://media.invalid/a?auth_key=example']) {
    assert.throws(() => cdnReference(value));
  }
});

test('only a selected file uploads, existing attachments keep their IDs, and each viewer resolves a fresh URL', async (t) => {
  const source = new File(['mock data'], 'deck.pptx');
  const options = {signal: new AbortController().signal};
  const uploads = [], reads = [];
  t.after(() => { delete globalThis.Wanwu; });
  globalThis.Wanwu = {files: {
    async upload(file, opts) {
      uploads.push(file);
      assert.equal(opts, options);
      return {id: 'attachment', storage: 'cos'};
    },
    async url(id, opts) {
      assert.equal(id, 'attachment');
      assert.deepEqual(opts, {cdn: true});
      reads.push(id);
      return {url: 'https://media.invalid/fresh/' + reads.length};
    }
  }};
  const saved = await saveAssetSource(source, options);
  assert.deepEqual(saved, {fileId: 'attachment'});
  assert.deepEqual(await saveAssetSource(saved), saved);
  assert.deepEqual(uploads, [source]);
  assert.equal(reads.length, 0);
  assert.equal(await resolveAssetSource(saved), 'https://media.invalid/fresh/1');
  assert.equal(await resolveAssetSource(saved), 'https://media.invalid/fresh/2');
  globalThis.Wanwu.files.upload = async () => { throw Error('upload failed'); };
  await assert.rejects(saveAssetSource(source), /upload failed/);
});

test('browser image upload keeps a compact hash-named preview separate and can replay its idempotency key', async t=>{
  const uploads=[], sha='7'.repeat(64), source=new File([Buffer.alloc(100000)], 'camera.jpg', {type:'image/jpeg'});
  let closed=0, failPreview=false;
  t.after(()=>{delete globalThis.Wanwu;delete globalThis.document;delete globalThis.createImageBitmap;});
  globalThis.Wanwu={files:{async upload(file,opts){
    uploads.push({file,opts});
    if(file===source)return {id:'image',sha256:sha};
    if(failPreview)throw Error('interrupted');
    return {id:'preview'};
  }}};
  globalThis.createImageBitmap=async()=>({width:1600,height:900,close(){closed++;}});
  globalThis.document={createElement:()=>({
    getContext:()=>({drawImage(){}}),
    toBlob(done,type){assert.equal(this.height,this.width*9/16);done(new Blob([Buffer.alloc(this.width===480?80000:21000)],{type}));}
  })};
  const ref=await saveAssetSource(source,{requestId:'original'});
  assert.deepEqual(ref,{fileId:'image',previewFileId:'preview'});
  assert.equal(uploads.length,2);
  assert.equal(uploads[1].file.name,'ww-preview-v1-'+sha+'.webp');
  assert.equal(uploads[1].file.size,21000);
  assert.notEqual(uploads[1].opts.requestId,'original');
  assert.deepEqual(await saveAssetSource(ref),ref);
  await saveAssetSource(source,{requestId:'original'});
  assert.equal(uploads[1].opts.requestId,uploads[3].opts.requestId);
  failPreview=true;
  assert.deepEqual(await saveAssetSource(source),{fileId:'image'});
  assert.deepEqual(await saveAssetSource(source,{preview:false}),{fileId:'image'});
  assert.equal(uploads.length,7);
  assert.equal(closed,3);
});

const tick=()=>new Promise(r=>setImmediate(r));
class ImageNode extends EventTarget {
  getAttribute(key){return this[key];}
  removeAttribute(key){delete this[key];}
}
test('a hidden gallery performs no work, identical visible previews share one ticket, detail requests the original only on demand',async t=>{
  const refs=[],observers=[],calls=[];
  t.after(()=>{delete globalThis.Wanwu;delete globalThis.IntersectionObserver;});
  globalThis.Wanwu={files:{autoRecover:true,url:async(id,opts)=>{calls.push([id,opts]);return {url:'signed-'+id};}}};
  globalThis.IntersectionObserver=class {
    constructor(handler){observers.push(handler);}
    observe(){}
    unobserve(){}
  };
  const ref={fileId:'full',previewFileId:'small'};
  for(let i=0;i<8;i++){
    const img=new ImageNode();
    refs.push({img,stop:bindAssetImage(img,ref)});
  }
  refs[0].stop();
  assert.equal(observers.length,1);
  observers[0](refs.map(({img})=>({target:img,isIntersecting:false})));
  await tick(); assert.equal(calls.length,0);
  observers[0](refs.map(({img})=>({target:img,isIntersecting:true})));
  await tick(); assert.deepEqual(calls,[['small',{cdn:true}]]);
  assert.equal(refs[0].img.src,undefined);
  assert.equal(refs[1].img.src,'signed-small');
  const detail=new ImageNode();
  bindAssetImage(detail,ref,{original:true});
  await tick();assert.equal(detail.src,'signed-full');
  refs[1].img.dispatchEvent(new Event('error'));await tick();
  assert.equal(calls.length,2,'host recovery must not be duplicated');
  assert.equal(refs[1].img.src,undefined);
  refs.forEach(row=>row.stop());
});

test('legacy browser renews one CDN ticket then uses the authorized path once and leaves a retryable placeholder',async t=>{
  const calls=[],errors=[];
  t.after(()=>{delete globalThis.Wanwu;});
  globalThis.Wanwu={files:{url:async(id,opts)=>{calls.push([id,opts]);return {url:id+calls.length};}}};
  const img=new ImageNode();
  const old=bindAssetImage(img,{fileId:'old'});
  bindAssetImage(img,{fileId:'new',previewFileId:'small'},{onError:e=>errors.push(e.message)});
  old();
  await tick();assert.equal(img.src,'small2');
  for(let i=0;i<4;i++){img.dispatchEvent(new Event('error'));await tick();}
  assert.deepEqual(calls.slice(1),[['small',{cdn:true}],['small',{cdn:true,refresh:true}],['small',{cdn:false,refresh:true}]]);
  assert.equal(img.src,undefined);
  assert.equal(errors.length,1);
});

test('an in-flight ticket cannot follow a canvas user switch',async t=>{
  t.after(()=>{delete globalThis.Wanwu;});
  globalThis.Wanwu={files:{url:async()=>({url:'private'})}};
  const pending=resolveAssetSource({fileId:'old'});
  globalThis.Wanwu={files:{url:async()=>({url:'fresh'})}};
  await assert.rejects(pending,/失效/);
  assert.equal(await resolveAssetSource({fileId:'old'}),'fresh');
});

test('when the first ticket request fails before assigning a src, a current host can return a scoped fallback',async t=>{
  const calls=[];
  t.after(()=>{delete globalThis.Wanwu;});
  globalThis.Wanwu={files:{autoRecover:true,async url(id,opts){
    calls.push(opts);
    if(opts.cdn)throw Error('unavailable');
    return {url:'protected'};
  }}};
  const img=new ImageNode();
  bindAssetImage(img,{fileId:'one'});
  await tick();
  assert.deepEqual(calls,[{cdn:true},{cdn:false,refresh:true}]);
  assert.equal(img.src,'protected');
  calls.length=0;
  globalThis.Wanwu.files.url=async(id,opts)=>{calls.push(opts);throw Object.assign(Error('forbidden'),{status:403});};
  bindAssetImage(img,{fileId:'two'});await tick();
  assert.deepEqual(calls,[{cdn:true}]);
  assert.equal(img.src,undefined);
});
