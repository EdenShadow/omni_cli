// Ship this module and assets/asset-source.mjs under the same paths in the
// page manifest. Persist only the returned record. Keep the request ID on retry.
import {bindAssetImage, saveAssetSource} from '../../assets/asset-source.mjs';

export async function uploadPhoto(file, requestId, signal, onPreviewError) {
  const ref = await saveAssetSource(file, {requestId, signal, onPreviewError});
  return {ref, size:file.size, title:file.name};
}

// Call for one mounted row. The page supplies a button containing a sized
// <img> and a text label for unavailable previews. Clicking opens a separate
// detail viewer. Dispose the row when filtering, unmounting or closing a panel.
export function bindCard(button, photo, openDetail) {
  const image = button.querySelector('img');
  const controller = new AbortController();
  const {signal} = controller;
  const missing = () => {
    image.hidden = true;
    button.dataset.preview = 'missing';
  };
  image.alt = photo.title;
  image.hidden = false;
  delete button.dataset.preview;
  if (photo.ref.previewFileId || photo.size < 65536) {
    bindAssetImage(image, photo.ref, {signal, onError:missing});
  } else {
    image.removeAttribute('src');
    missing();
  }
  button.addEventListener('click', () => openDetail(photo), {signal});
  return () => controller.abort();
}

// Call from the click handler. A retry starts a fresh binding. Bind the
// returned cleanup to the viewer's close event, including keyboard dismissal.
export function showOriginal(img, retry, photo) {
  const controller = new AbortController();
  const {signal} = controller;
  const display = () => {
    img.alt = photo.title;
    retry.hidden = true;
    bindAssetImage(img, photo.ref, {
      original:true, signal,
      onError:() => { retry.hidden = false; }
    });
  };
  retry.addEventListener('click',display,{signal});
  display();
  return () => {
    controller.abort();
    img.removeAttribute('src');
  };
}
