import {createHash} from 'node:crypto';
import {uploadRecord} from '../shared/mainland-upload.mjs';

const digests=bytes=>({
  md5:createHash('md5').update(bytes).digest('base64'),
  sha256:createHash('sha256').update(bytes).digest('hex')
});
export const sendRecord=(upload,bytes,request)=>uploadRecord(upload,bytes,request,digests);
