import { randomUUID } from 'node:crypto';
import { rows, execute, transaction } from '../config/db.js';
import { callAI } from './resume-ai.js';
import { getResume, deleteResume, resumeStorageConfigured } from './resume-storage.js';
import { HttpError } from '../utils/validation.js';

export async function processMatchingJob(job) {
  const token = job.processing_token;
  const stage = value => execute("UPDATE hrms.resume_matching_results SET stage=$1, updated_at=CURRENT_TIMESTAMP, lease_until=CURRENT_TIMESTAMP + INTERVAL '5 minutes' WHERE id=$2 AND processing_token=$3", [value,job.id,token]);
  const { designation, ...criteria } = job.criteria_snapshot;
  try {
    const bytes = await getResume(job.resume_storage_path);
    const body = new FormData(); body.set('file', new Blob([bytes], { type: job.resume_mime }), job.resume_filename);
    await stage('extracting');
    const extraction = await callAI('/extract', body);
    await stage('identifying');
    const features = await callAI('/identify', { text: extraction.text, criteria });
    await stage('comparing');
    const semantic = await callAI('/compare', { text: features.professional_text, criteria });
    await stage('calculating');
    const components = { semantic, skills: features.skills, experience: features.experience, education: features.education };
    const result = await callAI('/score', { components, weights: criteria.weights });
    if (!Number.isFinite(result.final_score) || result.final_score < 0 || result.final_score > 100 || !result.breakdown) throw new Error('Invalid AI response');
    result.project_analysis = features.project_analysis;
    result.warnings = [...(extraction.warnings || []), ...(features.warnings || [])];
    // Raw resume text is never saved in the database or logs.
    const scores = ['semantic','skills','experience','education'].map(k => {
      const value = result.breakdown[k]?.score;
      if (value !== null && (!Number.isFinite(value) || value < 0 || value > 100)) throw new Error('Invalid component score');
      return value;
    });
    await execute(`UPDATE hrms.resume_matching_results SET stage='completed', analysis=$1, semantic_score=$2,
      skills_score=$3, experience_score=$4, education_score=$5, final_score=$6, error_message=NULL,
      lease_until=NULL, processing_token=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=$7 AND processing_token=$8`,
    [JSON.stringify(result), ...scores, result.final_score, job.id, token]);
  } catch (error) {
    await execute(`UPDATE hrms.resume_matching_results SET stage='failed', error_message=$1, lease_until=NULL,
      processing_token=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND processing_token=$3`,
    [error instanceof HttpError ? error.message : 'Analysis could not complete. Check the AI service and retry.', job.id, token]);
  }
}

export async function matchingTick() {
  // Interrupted uploads retain their generated path until cleanup has succeeded.
  const stale = await rows("SELECT id, resume_storage_path FROM hrms.resume_matching_results WHERE stage='uploading' AND updated_at < CURRENT_TIMESTAMP - INTERVAL '10 minutes' LIMIT 5");
  for (const job of stale) {
    await deleteResume(job.resume_storage_path);
    await execute("UPDATE hrms.resume_matching_results SET stage='failed', error_message='Upload was interrupted. Submit the resume again.', updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND stage='uploading'", [job.id]);
  }
  const job = await transaction(async connection => {
    const [pending] = await rows(`SELECT * FROM hrms.resume_matching_results WHERE storage_ready=TRUE AND
      (stage='queued' OR (stage IN ('extracting','identifying','comparing','calculating') AND lease_until < CURRENT_TIMESTAMP))
      ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`, [], connection);
    if (!pending) return null;
    if (pending.attempts >= 3) {
      await execute("UPDATE hrms.resume_matching_results SET stage='failed', error_message='Processing was interrupted repeatedly. Check the AI service and retry.', processing_token=NULL, lease_until=NULL WHERE id=$1",[pending.id],connection);
      return null;
    }
    const token = randomUUID();
    await execute("UPDATE hrms.resume_matching_results SET stage='extracting', attempts=attempts+1, processing_token=$1, lease_until=CURRENT_TIMESTAMP + INTERVAL '5 minutes', updated_at=CURRENT_TIMESTAMP WHERE id=$2", [token,pending.id],connection);
    return { ...pending, processing_token: token };
  });
  if (job) await processMatchingJob(job);
}

export function startResumeWorker() {
  if (!resumeStorageConfigured() || !process.env.AI_SERVICE_TOKEN) return async () => {};
  let active;
  const tick = () => { active ??= matchingTick().catch(() => console.warn('Resume Matching worker could not run. Check module migrations and service configuration.')).finally(() => { active = null; }); };
  const timer = setInterval(tick, 4000); timer.unref(); tick();
  return async () => { clearInterval(timer); await active; };
}
