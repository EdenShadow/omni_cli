// Bound a read/restore operation even when a transport ignores AbortSignal.
export async function requestWithDeadline(run, {signal, timeoutMs = 15000} = {}) {
  const controller = new AbortController();
  let timer,finished=false;
  const cancel = () => controller.abort(signal.reason);
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, {once: true});
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(controller.signal.reason || new DOMException('Aborted', 'AbortError'));
    if (controller.signal.aborted) onAbort();
    else controller.signal.addEventListener('abort', onAbort, {once: true});
  });
  const progress=()=>{
    if(finished||controller.signal.aborted)return;
    clearTimeout(timer);
    timer=setTimeout(()=>controller.abort(Object.assign(new Error('Connection timed out'),{code:'REQUEST_TIMEOUT'})),timeoutMs);
  };
  progress();
  try {
    return await Promise.race([aborted, Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return run(controller.signal,progress);
    })]);
  } finally {
    finished=true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    controller.signal.removeEventListener('abort', onAbort);
  }
}

// Reset inactivity only for bytes actually received, not a polling timer.
// Keep UTF-8 decoding and JSON parsing identical to Response.json().
export function readProgressJson(response,progress){
  if(!progress||!response.body?.pipeThrough)return response.json();
  const body=response.body.pipeThrough(new TransformStream({
    transform(chunk,controller){if(chunk.byteLength)progress();controller.enqueue(chunk);}
  }));
  return new Response(body).json();
}
