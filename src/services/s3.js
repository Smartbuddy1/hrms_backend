import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHash, randomUUID } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { HttpError } from '../utils/validation.js';
import { mkdir, readFile, writeFile, unlink, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

let configuration;

export const s3Configured = () => Boolean(process.env.S3_BUCKET && process.env.AWS_REGION);
export const localStorage = () => process.env.DOCUMENT_STORAGE === 'local';
export const storageConfigured = () => localStorage() || s3Configured();
const localRoot = () => resolve(fileURLToPath(new URL('../../', import.meta.url)), process.env.LOCAL_UPLOAD_DIR || 'private-uploads');
function localPath(key) {
  if (!/^local\/[0-9a-f-]{36}$/.test(key)) throw new HttpError(400, 'Invalid document key.');
  return resolve(localRoot(), key.slice(6));
}

export async function checkStorageConfiguration() {
  if (localStorage()) {
    await mkdir(localRoot(), { recursive: true });
    await access(localRoot(), constants.W_OK);
    return;
  }
  storage();
}

function storage() {
  if (configuration) return configuration;
  if (!s3Configured()) throw new HttpError(503, 'Document storage is not configured. Contact your administrator.');
  const bucket = process.env.S3_BUCKET;
  const prefix = process.env.S3_KEY_PREFIX || 'aarya-hrms';
  if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(prefix) || prefix.length > 200) {
    throw new HttpError(503, 'Document storage prefix is invalid. Contact your administrator.');
  }
  let endpoint;
  if (process.env.S3_ENDPOINT) {
    try {
      const url = new URL(process.env.S3_ENDPOINT);
      if (process.env.NODE_ENV === 'production' || !['http:', 'https:'].includes(url.protocol) ||
          !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) throw new Error();
      endpoint = url.origin;
    } catch {
      throw new HttpError(503, 'S3_ENDPOINT is only supported for a local development S3 server.');
    }
  }
  const client = new S3Client({ region: process.env.AWS_REGION, ...(endpoint && { endpoint, forcePathStyle: true }) });
  configuration = { bucket, prefix, client };
  return configuration;
}

export const newObjectKey = () => localStorage() ? `local/${randomUUID()}` : `${storage().prefix}/${randomUUID()}`;

async function run(key, operation) {
  const { bucket, prefix, client } = storage();
  if (!key.startsWith(prefix + '/')) throw new HttpError(503, 'Document storage prefix does not match the stored file.');
  try {
    return await operation({ Bucket: bucket, Key: key }, client, { abortSignal: AbortSignal.timeout(15000) });
  } catch (error) {
    console.warn('S3 document operation failed (' + (error.name || 'Error') + ').');
    throw new HttpError(503, 'Document storage could not complete the request. Please try again.');
  }
}

export async function uploadObject(key, file) {
  if (key.startsWith('local/')) {
    await mkdir(localRoot(), { recursive: true });
    await writeFile(localPath(key), file.content, { flag: 'wx', mode: 0o600 });
    return;
  }
  await run(key, (object, client, options) => client.send(new PutObjectCommand({
    ...object,
    Body: file.content,
    ContentType: file.mime_type,
    ChecksumSHA256: createHash('sha256').update(file.content).digest('base64'),
    IfNoneMatch: '*',
  }), options));
}

export async function readObject(key) {
  if (key.startsWith('local/')) return readFile(localPath(key));
  return run(key, async (object, client, options) => {
    const { Body } = await client.send(new GetObjectCommand(object), options);
    return Buffer.from(await Body.transformToByteArray());
  });
}

export async function removeObject(key) {
  if (key.startsWith('local/')) {
    await unlink(localPath(key)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    return;
  }
  await run(key, (object, client, options) => client.send(new DeleteObjectCommand(object), options));
}

export function signedDocumentUrl(key, download) {
  return run(key, (object, client) => getSignedUrl(client, new GetObjectCommand({
    ...object, ResponseContentDisposition: download ? 'attachment' : 'inline',
  }), { expiresIn: 60 }));
}
