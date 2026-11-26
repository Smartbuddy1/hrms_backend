import Busboy from 'busboy';
import { HttpError } from '../utils/validation.js';
export const maxResumeBytes = 8 * 1024 * 1024;
export const parseMatchingUpload = req => new Promise((resolve, reject) => {
  let parser;
  try { parser = Busboy({ headers: req.headers, limits: { fileSize: maxResumeBytes, files: 1, fields: 4, fieldSize: 1000, parts: 5 } }); }
  catch { reject(new HttpError(400, 'Send one resume and candidate information.')); return; }
  const fields = {}; let file, failure;
  const fail = message => { failure ||= new HttpError(400, message); };
  parser.on('field', (name, value, info) => {
    if (!['candidate_name','position_id','request_id','candidate_id'].includes(name) || Object.hasOwn(fields,name) || info.valueTruncated) return fail('Invalid or duplicate form field.');
    fields[name] = value;
  });
  parser.on('file', (name, stream, info) => {
    if (name !== 'resume' || !info.filename) { stream.resume(); fail('Choose one resume file.'); return; }
    const chunks = [];
    stream.on('data', data => chunks.push(data));
    stream.on('limit', () => fail('Resume must be no larger than 8 MiB.'));
    stream.on('error', () => fail('Resume upload was interrupted.'));
    stream.on('end', () => { file = { bytes: Buffer.concat(chunks), name: info.filename.replace(/[\p{Cc}]/gu,'').slice(-255) }; });
  });
  for (const event of ['filesLimit','fieldsLimit','partsLimit']) parser.on(event, () => fail('Upload exactly one resume with the required fields.'));
  parser.on('error', () => reject(new HttpError(400, 'Invalid multipart upload.')));
  req.on('aborted', () => reject(new HttpError(400, 'Upload interrupted.')));
  parser.on('close', () => {
    if (failure) return reject(failure);
    if (!file?.bytes.length) return reject(new HttpError(400, 'Choose a non-empty resume.'));
    const pdf = /\.pdf$/i.test(file.name), docx = /\.docx$/i.test(file.name);
    if (!pdf && !docx || pdf && !file.bytes.subarray(0,5).equals(Buffer.from('%PDF-')) || docx && !file.bytes.subarray(0,4).equals(Buffer.from('504b0304','hex'))) {
      return reject(new HttpError(400, 'Choose a valid PDF or DOCX resume; the contents must match the extension.'));
    }
    resolve({ fields, file: { ...file, extension: pdf ? 'pdf' : 'docx', mime: pdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } });
  });
  req.pipe(parser);
});
