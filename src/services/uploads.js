import Busboy from 'busboy';
import { extname } from 'node:path';
import { Worker } from 'node:worker_threads';
import { HttpError, invalid } from '../utils/validation.js';

const maxBytes = 8 * 1024 * 1024;
export const multipart = req => new Promise((resolve, reject) => {
  let parser;
  try {
    parser = Busboy({ headers: req.headers, limits: { fileSize: maxBytes + 1, files: 1, fields: 0 } });
  } catch {
    reject(new HttpError(400, 'Choose a file to upload.'));
    return;
  }
  let file;
  parser.on('file', (field, stream, info) => {
    if (field !== 'file' || !info.filename) {
      stream.resume();
      reject(new HttpError(400, 'Choose a file to upload.'));
      return;
    }
    const chunks = [];
    stream.on('data', chunk => chunks.push(chunk));
    stream.on('limit', () => reject(new HttpError(413, 'Files may be up to 8 MiB.')));
    stream.on('error', reject);
    stream.on('end', () => { file = { file_name: info.filename, content: Buffer.concat(chunks) }; });
  });
  parser.on('filesLimit', () => reject(new HttpError(400, 'Upload one file at a time.')));
  parser.on('fieldsLimit', () => reject(new HttpError(400, 'Only a file is accepted.')));
  parser.on('error', () => reject(new HttpError(400, 'The upload could not be read.')));
  req.on('aborted', () => reject(new HttpError(400, 'The upload was interrupted.')));
  parser.on('close', () => {
    if (!file?.content.length) return reject(new HttpError(400, 'Choose a non-empty file.'));
    resolve(file);
  });
  req.pipe(parser);
});

const formats = {
  '.pdf': ['application/pdf', '255044462d'],
  '.jpg': ['image/jpeg', 'ffd8ff'],
  '.jpeg': ['image/jpeg', 'ffd8ff'],
  '.png': ['image/png', '89504e470d0a1a0a'],
  '.doc': ['application/msword', 'd0cf11e0a1b11ae1'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '504b0304'],
};

export const wordMimeType = mime => ['application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'].includes(mime);

export function extractWord(content) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./word-preview.js', import.meta.url), {
      workerData: content, resourceLimits: { maxOldGenerationSizeMb: 64 },
    });
    const failed = () => reject(new HttpError(400, 'The Word résumé could not be read. Try saving it as a PDF.'));
    const timeout = setTimeout(() => { failed(); void worker.terminate(); }, 5000);
    worker.once('message', resolve);
    worker.once('error', failed);
    worker.once('exit', () => { clearTimeout(timeout); failed(); });
  });
}

export async function validateUpload(req, type) {
  const file = await multipart(req);
  return validateFile(file, type);
}

export async function validateFile(file, type) {
  if (file.content.length > maxBytes) throw new HttpError(413, 'Files may be up to 8 MiB.');
  const extension = extname(file.file_name).toLowerCase();
  const allowed = type === 'candidate' ? ['.pdf', '.doc', '.docx'] :
    type === 'image' ? ['.jpg', '.jpeg', '.png'] : ['.pdf', '.jpg', '.jpeg', '.png'];
  if (!allowed.includes(extension)) invalid('Choose a ' + allowed.map(ext => ext.slice(1).toUpperCase()).join(', ') + ' file.');
  const [mime, signature] = formats[extension];
  if (!file.content.subarray(0, signature.length / 2).equals(Buffer.from(signature, 'hex'))) {
    invalid('The contents do not match the file extension.');
  }
  if (extension === '.pdf' && !file.content.subarray(-1024).includes(Buffer.from('%%EOF'))) invalid('The PDF file is incomplete.');
  if (wordMimeType(mime)) await extractWord(file.content);
  return {
    ...file, file_name: file.file_name.replace(/[\p{Cc}]/gu, '').slice(-255), mime_type: mime,
  };
}
