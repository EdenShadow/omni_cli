import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {openFiles, closeFiles} from './transport.mjs';

const limit = 64 * 1024;

// Never decode a caller-supplied path. Work on bytes from the already checked
// handle, so a symlink swap cannot add a different file to an attachment.
async function encode(bytes, dir) {
  const sharp = await import('sharp').then(m => m.default).catch(() => null);
  if (sharp) {
    for (const size of [480, 320, 224]) {
      const result = await sharp(bytes,{limitInputPixels:48e6})
        .rotate().resize(size,size,{fit:'inside',withoutEnlargement:true})
        .webp({quality:78}).toBuffer();
      if (result.length < limit) return {bytes:result,ext:'webp'};
    }
  } else if (process.platform === 'darwin') {
    // Standalone Mac skills have no node_modules. Use the system image codec.
    const input = path.join(dir,'image'), output = path.join(dir,'thumb.png');
    await writeFile(input,bytes,{flag:'wx',mode:0o600});
    for (const size of [320,160,112]) {
      await promisify(execFile)('/usr/bin/sips',['-Z',String(size),'-s','format','png',input,'--out',output],{timeout:10000});
      const result = await readFile(output);
      if (result.length && result.length < limit) return {bytes:result,ext:'png'};
    }
  }
}

export function canPreview(file) {
  return file.size >= limit && file.size <= 32 * 1024 * 1024 && /\.(png|jpe?g|webp)$/i.test(file.path) && /^[a-f0-9]{64}$/.test(file.sha256);
}

export async function withAssetPreview(item, sha, contextFile, save) {
  if (item.size < limit || item.size > 32 * 1024 * 1024 || !/\.(png|jpe?g|webp)$/i.test(item.name)) return;
  const bytes = Buffer.alloc(item.size);
  let offset = 0;
  while (offset < item.size) {
    const {bytesRead} = await item.file.read(bytes,offset,item.size-offset,offset);
    if (!bytesRead) throw Error('Image changed during preview');
    offset += bytesRead;
  }
  if (createHash('sha256').update(bytes).digest('hex') !== sha) throw Error('Image changed during preview');
  // Only ordinary raster inputs, never PDF, SVG or other active content.
  if (!(bytes.readUInt32BE(0)===0x89504e47 || bytes.readUInt16BE(0)===0xffd8 ||
    bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP')) return;
  const dir = await mkdtemp(path.join(tmpdir(),'wanwu-preview-'));
  try {
    const thumb = await encode(bytes,dir);
    if (!thumb) throw Error('Thumbnail codec unavailable');
    const digest = createHash('sha256').update(thumb.bytes).digest('hex');
    const target = path.join(dir,'ww-preview-v1-'+sha+'.'+thumb.ext);
    await writeFile(target,thumb.bytes,{flag:'wx',mode:0o600});
    const handles = await openFiles([target],contextFile,limit);
    try { return await save(handles[0],digest); }
    finally { await closeFiles(handles); }
  } finally { await rm(dir,{recursive:true,force:true}); }
}
