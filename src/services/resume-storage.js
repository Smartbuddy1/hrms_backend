import { localStorage, s3Configured, newObjectKey, uploadObject, readObject, removeObject, signedDocumentUrl } from './s3.js';
const useS3 = () => !localStorage() && s3Configured();
export const newResumePath = (id, extension) => useS3() ? newObjectKey() : `matching/${id}.${extension}`;
import { createClient } from '@supabase/supabase-js';
import { HttpError } from '../utils/validation.js';
const bucket = 'candidate-resumes';
let instance;
export function resumeStorageConfigured() { return useS3() || Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY); }
function client() {
  if (instance) return instance;
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new HttpError(503, 'Resume Matching storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in backend/.env.');
  let url;
  try { url = new URL(process.env.SUPABASE_URL); } catch { throw new HttpError(503, 'Invalid Supabase storage configuration.'); }
  const project = process.env.SUPABASE_STORAGE_PROJECT_REF || process.env.SUPABASE_PROJECT_REF;
  if (url.protocol !== 'https:' || url.hostname !== `${project}.supabase.co` || url.username || url.password || url.pathname !== '/') {
    throw new HttpError(503, 'Supabase Storage must match its configured project reference over verified HTTPS.');
  }
  instance = createClient(url.origin, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(30000) }) },
  });
  return instance;
}
function key(path) {
  if (!/^matching\/[0-9a-f-]{36}\.(pdf|docx)$/.test(path)) throw new HttpError(400, 'Invalid resume path.');
  return path;
}
export async function assertResumeBucket() {
  if (useS3()) return;
  const { data, error } = await client().storage.getBucket(bucket);
  if (error || !data || data.public) throw new HttpError(503, 'Create the private candidate-resumes bucket using backend/supabase/resume-storage.sql.');
}
export async function putResume(path, content, contentType) {
  if (!path.startsWith('matching/')) return uploadObject(path, {content, mime_type: contentType});
  const { error } = await client().storage.from(bucket).upload(key(path), content, { contentType, upsert: false });
  if (error) throw new HttpError(503, 'Supabase could not save the resume. Please retry.');
}
export async function getResume(path) {
  if (!path.startsWith('matching/')) return readObject(path);
  const { data, error } = await client().storage.from(bucket).download(key(path));
  if (error || !data) throw new HttpError(503, 'The private resume could not be retrieved from Supabase.');
  return Buffer.from(await data.arrayBuffer());
}
export async function deleteResume(path) {
  if (!path.startsWith('matching/')) return removeObject(path);
  const { error } = await client().storage.from(bucket).remove([key(path)]);
  if (error) throw new HttpError(503, 'Supabase could not remove the interrupted upload.');
}
export async function signedResume(path, download) {
  if (!path.startsWith('matching/')) return {url: await signedDocumentUrl(path, download), expires_in: 60};
  await assertResumeBucket();
  const { data, error } = await client().storage.from(bucket).createSignedUrl(key(path), 60, download ? { download: true } : undefined);
  if (error || !data?.signedUrl) throw new HttpError(503, 'Could not create a temporary resume link.');
  return { url: data.signedUrl, expires_in: 60 };
}
