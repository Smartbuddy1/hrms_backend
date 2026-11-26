import { HttpError } from '../utils/validation.js';
export function aiConfiguration() {
  const token = process.env.AI_SERVICE_TOKEN;
  if (!token || token.length < 32) throw new HttpError(503, 'Resume Matching AI service token is not configured.');
  let url;
  try { url = new URL(process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001'); } catch { throw new HttpError(503, 'Invalid AI service URL.'); }
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) {
    throw new HttpError(503, 'AI service must use local HTTP or verified private HTTPS.');
  }
  return { base: url.origin, token };
}
export async function callAI(path, body) {
  const { base, token } = aiConfiguration();
  const multipart = body instanceof FormData;
  let response;
  try {
    response = await fetch(base + path, { method: body ? 'POST' : 'GET', redirect: 'error',
      headers: { 'X-AI-Service-Token': token, ...(!multipart && body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? multipart ? body : JSON.stringify(body) : undefined, signal: AbortSignal.timeout(120000) });
  } catch { throw new HttpError(503, 'Python AI service is unavailable or timed out. Start it and retry analysis.'); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if ([400,413,422].includes(response.status)) throw new HttpError(422, typeof data.detail === 'string' ? data.detail : 'The resume or position criteria could not be processed.');
    throw new HttpError(503, 'Python AI service is not ready. Check its local model installation and service token.');
  }
  return data;
}
