// Call for references intended to remain in a canvas after the current session.
export function cdnReference(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\s\\]/.test(value)) {
    throw Error('请提供可长期引用的 HTTPS 素材地址');
  }
  const url = new URL(value);
  const protectedQuery = /^(?:sign(?:ature)?|sig|token|access_token|authorization|auth_key|expires?|policy|key-pair-id|hdnts|hdnea|x-amz-.+|x-goog-.+|q-(?:ak|sign-.+|signature)|x-cos-security-token|x-oss-(?:signature.+|signature|credential|expires|security-token)|ossaccesskeyid)$/i;
  if (url.username || url.password || /\/api\/canvas-content\//i.test(url.pathname) ||
      [...url.searchParams.keys()].some(key => protectedQuery.test(key))) {
    throw Error('临时或带凭据的地址请使用原附件 ID 或由来源按权限刷新');
  }
  return {url:value};
}

// Preview data is scoped to the same canvas as the original. A saved reference
// never contains a ticket, a blob URL, a local path or an image's bytes.
const idRef = ({fileId, previewFileId}) => ({
  fileId, ...(typeof previewFileId === 'string' && previewFileId && previewFileId !== fileId ? {previewFileId} : {})
});
const previewMin = 64 * 1024;

// Rebuild the lookup from one authorized files.list() snapshot. Do not
// associate thumbnails across canvases, or assume the viewer can see both.
export function previewIndex(files) {
  const previews = new Map();
  for (const file of files) {
    if (file.role !== 'attachment' || !file.id || !(file.size > 0 && file.size < previewMin)) continue;
    const match = /^ww-preview-v1-([a-f0-9]{64})\.(webp|png)$/.exec(file.path);
    if (match && file.mime === 'image/'+match[2]) previews.set(match[1],file.id);
  }
  return previews;
}

async function thumbnail(file, sha) {
  if (file.size < previewMin || file.size > 32 * 1024 * 1024 ||
      !/^[a-f0-9]{64}$/.test(sha) ||
      !/^image\/(?:jpeg|png|webp|avif)$/i.test(file.type) ||
      !globalThis.document || !globalThis.createImageBitmap) return;
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    for (const width of [480, 320, 224]) {
      const scale = Math.min(1, width / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.78));
      if (blob?.size && blob.size < previewMin && blob.size < file.size) {
        const ext = blob.type === 'image/webp' ? 'webp' : 'png';
        return new File([blob], 'ww-preview-v1-' + sha + '.' + ext, {type:blob.type});
      }
    }
  } finally { bitmap.close(); }
}

// Deterministic UUID, separate from the original's idempotency key. Different
// encoders may yield different bytes for a preview of the same source image.
async function previewRequestId(id, file) {
  if (!globalThis.crypto?.subtle) return globalThis.Wanwu.uuid();
  const data = new Blob(['wanwu-preview-v1:', id, ':', file]);
  const digest = await crypto.subtle.digest('SHA-256', await data.arrayBuffer());
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0,8), hex.slice(8,12), '4'+hex.slice(13,16), 'a'+hex.slice(17,20), hex.slice(20,32)].join('-');
}

// Browser-side helper for a canvas with a URL input and a file picker/drop target.
export async function saveAssetSource(source, options) {
  if (typeof source === 'string') return cdnReference(source);
  if (typeof source?.fileId === 'string' && source.fileId) return idRef(source);
  if (typeof File === 'undefined' || !(source instanceof File)) throw Error('请选择文件、现有附件或 CDN 地址');
  const files = globalThis.Wanwu.files;
  const file = await files.upload(source, options);
  const ref = {fileId:file.id};
  if (options?.preview === false) return ref;
  try {
    options?.signal?.throwIfAborted();
    const preview = await thumbnail(source, file.sha256);
    if (preview) {
      const requestId = await previewRequestId(file.id, preview);
      if (files !== globalThis.Wanwu.files) return ref;
      options?.signal?.throwIfAborted();
      const saved = await files.upload(preview, {requestId, signal:options?.signal});
      ref.previewFileId = saved.id;
    }
  } catch (error) {
    // A failed optional derivative must not cause a second original upload.
    options?.signal?.throwIfAborted();
    options?.onPreviewError?.(error);
  }
  return ref;
}

// Only coalesce in-flight requests. The host owns permission checks, region
// selection and ticket lifetime. No long-lived cache in an authored page.
const pending = new WeakMap();
export async function resolveAssetSource(ref, {preview=false, cdn=true, refresh=false}={}) {
  if (!ref.fileId) return cdnReference(ref.url).url;
  const id = (preview && ref.previewFileId) || ref.fileId;
  const files = globalThis.Wanwu.files;
  let requests = pending.get(files);
  if (!requests) pending.set(files, requests = new Map());
  const key = JSON.stringify([id, cdn, refresh]);
  if (!requests.has(key)) {
    const entry = Promise.resolve().then(() => files.url(id, refresh ? {cdn,refresh} : {cdn}))
      .then(result => {
        if (files !== globalThis.Wanwu.files || !result?.url) throw Error('附件地址已失效');
        return result.url;
      }).finally(() => requests.delete(key));
    requests.set(key,entry);
  }
  return requests.get(key);
}

// One observer delivers every visible card in the same callback. Even a
// synchronous host response can then be shared before microtasks resume.
const bindings = new WeakMap(), waiting = new WeakMap();
let viewport;
function observe(img, start) {
  viewport ??= new IntersectionObserver(entries=>{
    for (const entry of entries) if (entry.isIntersecting) waiting.get(entry.target)?.();
  });
  waiting.set(img,start);
  viewport.observe(img);
}
function unobserve(img) {
  if (waiting.delete(img)) viewport.unobserve(img);
}

// Bind an empty <img> with dimensions and alt text. Dispose when its card or
// panel unmounts. Never promote a failed thumbnail to a multi-MB original.
export function bindAssetImage(img, ref, {original=false, onError, signal}={}) {
  bindings.get(img)?.();
  if (!img.getAttribute('src')?.startsWith('data:')) img.removeAttribute('src');
  if (signal?.aborted) return () => {};
  const files = globalThis.Wanwu?.files;
  let disposed = false, started = false, attempt = 0;
  const stop = () => {
    if (disposed) return;
    disposed = true;
    unobserve(img);
    img.removeEventListener('error', failed);
    signal?.removeEventListener('abort',stop);
    bindings.delete(img);
  };
  function failed() {
    if (disposed) return;
    img.removeEventListener('error',failed);
    // On recent hosts a capture listener has already handled expired
    // signatures, region failover and the authorized non-CDN path.
    if (ref.fileId && files && files === globalThis.Wanwu?.files && !files.autoRecover && ++attempt <= 2) {
      void load();
      return;
    }
    img.removeAttribute('src');
    stop();
    onError?.(new Error('图片加载失败'));
  }
  async function load() {
    try {
      if (ref.fileId && files !== globalThis.Wanwu?.files) throw Error('画布已切换');
      const url = await resolveAssetSource(ref,{preview:!original,cdn:attempt<2,refresh:attempt>0});
      if (disposed) return;
      img.addEventListener('error',failed);
      img.src = url;
    } catch (error) {
      // The host's image error handler is only active once a src was set.
      // If the ticket request itself failed, try a protected ticket once.
      if (!disposed && ref.fileId && files?.autoRecover && files === globalThis.Wanwu?.files &&
          attempt===0 && ![401,403,404].includes(error?.status)) {
        attempt=2;
        return load();
      }
      failed();
    }
  }
  function start() {
    if (disposed || started) return;
    started = true;
    unobserve(img);
    void load();
  }
  bindings.set(img,stop);
  signal?.addEventListener('abort',stop,{once:true});
  img.decoding = 'async';
  img.loading = original ? 'eager' : 'lazy';
  if (!original && globalThis.IntersectionObserver) observe(img,start);
  else start();
  return stop;
}
