import { Router } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { rows, execute } from '../config/db.js';
import { requireHR } from '../middleware/auth.js';
import { HttpError, text, integer, choice, missing } from '../utils/validation.js';
import { criteriaSnapshot, validUuid } from '../services/resume-criteria.js';
import { parseMatchingUpload } from '../services/resume-upload.js';
import { newResumePath, assertResumeBucket, putResume, signedResume } from '../services/resume-storage.js';
import { callAI } from '../services/resume-ai.js';

export const resumeMatching = Router();
resumeMatching.use(requireHR);
resumeMatching.post('/positions', async (req,res) => {
  const designation = text(req.body?.designation,'Position name');
  if (designation.length > 160) throw new HttpError(422,'Position name must be at most 160 characters.');
  const [existing] = await rows('SELECT id,deleted_at FROM hrms.resume_position_criteria WHERE lower(designation)=lower($1)',[designation]);
  if (existing && !existing.deleted_at) throw new HttpError(409,'This position already exists. Use its edit icon.');
  const id = existing?.id || randomUUID();
  if (existing) await execute('UPDATE hrms.resume_position_criteria SET deleted_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=$1',[id]);
  else await execute('INSERT INTO hrms.resume_position_criteria (id,designation) VALUES ($1,$2)',[id,designation]);
  res.status(201).json({id,designation});
});
resumeMatching.delete('/positions/:id', async (req,res) => {
  const changed = await execute('UPDATE hrms.resume_position_criteria SET deleted_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND deleted_at IS NULL',[validUuid(req.params.id,'position')]);
  if (!changed) missing('Position not found.');
  res.sendStatus(204);
});
const limited = rateLimit({ windowMs: 60000, limit: 10, message: { message: 'Too many analysis requests. Please wait a minute.' } });
const hash = value => createHash('sha256').update(value).digest('hex');
const fields = `r.id, r.candidate_id, r.candidate_name, r.position_id, r.criteria_snapshot, r.resume_filename,
  r.stage, r.storage_ready, r.error_message, r.analysis, r.review_status, r.created_at, r.updated_at`;

resumeMatching.get('/positions', async (req,res) => {
  const positions = await rows('SELECT * FROM hrms.resume_position_criteria WHERE deleted_at IS NULL ORDER BY designation');
  res.json(positions.map(row => {
    try { const criteria = criteriaSnapshot(row); return { id:row.id, designation:row.designation, configured:Boolean(row.id), criteria }; }
    catch { return { id:row.id, designation:row.designation, configured:false, message:'Approved position criteria are not configured.' }; }
  }));
});
resumeMatching.put('/positions/criteria', async (req,res) => {
  const designation = text(req.body?.designation,'Existing position');
  const positionId = req.body?.id ? validUuid(req.body.id,'position') : null;
  const [previous] = await rows('SELECT * FROM hrms.resume_position_criteria WHERE deleted_at IS NULL AND ' + (positionId ? 'id=$1' : 'designation=$1'),[positionId || designation]);
  if (!previous) missing('Position not found.');
  const [duplicate] = await rows('SELECT id FROM hrms.resume_position_criteria WHERE lower(designation)=lower($1) AND id<>$2',[designation,previous.id]);
  if (duplicate) throw new HttpError(409,'A position with this name already exists.');
  if (typeof req.body?.job_description !== 'string') throw new HttpError(422,'Enter a job description of at least 30 characters.');
  const criteria = criteriaSnapshot({ designation, job_description:req.body.job_description,
    required_skills:req.body.required_skills, experience_years:req.body.experience_years === '' ? null : req.body.experience_years,
    education_requirements:req.body.education_requirements, weights:previous?.weights });
  const [saved] = await rows(`UPDATE hrms.resume_position_criteria SET designation=$1,
    job_description=$2,required_skills=$3,experience_years=$4,education_requirements=$5,
    updated_at=CURRENT_TIMESTAMP WHERE id=$6 AND deleted_at IS NULL RETURNING id`,[designation,criteria.job_description,
    JSON.stringify(criteria.required_skills),criteria.experience_years,JSON.stringify(criteria.education_requirements),previous.id]);
  if (!saved) missing('Position not found.');
  res.json({id:saved.id,designation,configured:true,criteria});
});
resumeMatching.get('/results', async (req,res) => {
  res.json(await rows(`SELECT ${fields} FROM hrms.resume_matching_results r ORDER BY r.created_at DESC LIMIT 100`));
});
resumeMatching.get('/results/:id', async (req,res) => {
  const [record] = await rows(`SELECT ${fields} FROM hrms.resume_matching_results r WHERE r.id=$1`,[validUuid(req.params.id,'result')]);
  if (!record) missing('Analysis result not found.'); res.json(record);
});
resumeMatching.get('/candidate/:id', async (req,res) => {
  res.json(await rows(`SELECT ${fields} FROM hrms.resume_matching_results r WHERE candidate_id=$1 ORDER BY created_at DESC`,[integer(req.params.id,'candidate')]));
});
resumeMatching.get('/results/:id/resume', async (req,res) => {
  const [record] = await rows('SELECT resume_storage_path,storage_ready,resume_mime FROM hrms.resume_matching_results WHERE id=$1',[validUuid(req.params.id,'result')]);
  if (!record || !record.storage_ready) missing('Resume not available.');
  res.json({ ...await signedResume(record.resume_storage_path, req.query.download === '1'), mime_type:record.resume_mime });
});
resumeMatching.patch('/:id/status', async (req,res) => {
  const status = choice(req.body?.status,'review status',['HR Review','Shortlisted','Not Selected']);
  const changed = await execute("UPDATE hrms.resume_matching_results SET review_status=$1,reviewed_by=$2,reviewed_at=CURRENT_TIMESTAMP WHERE id=$3 AND stage='completed'",[status,req.user.id,validUuid(req.params.id,'result')]);
  if (!changed) throw new HttpError(409,'Only a completed analysis can be marked for review.'); res.json({ status });
});
resumeMatching.post('/results/:id/retry', limited, async (req,res) => {
  await callAI('/health');
  const changed = await execute("UPDATE hrms.resume_matching_results SET stage='queued',attempts=0,error_message=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND stage='failed' AND storage_ready=TRUE",[validUuid(req.params.id,'result')]);
  if (!changed) throw new HttpError(409,'This analysis cannot be retried. Upload the resume again if the upload failed.');
  res.json({ stage:'queued' });
});
resumeMatching.post('/analyze', limited, async (req,res) => {
  const { fields:form, file } = await parseMatchingUpload(req);
  const name = text(form.candidate_name,'Candidate name');
  const position = validUuid(form.position_id,'position');
  const id = validUuid(form.request_id,'analysis request');
  const candidateId = form.candidate_id ? integer(form.candidate_id,'candidate') : null;
  if (candidateId) {
    const [candidate] = await rows('SELECT full_name FROM hrms.candidates WHERE id=$1',[candidateId]);
    if (!candidate || candidate.full_name !== name) throw new HttpError(400,'Linked candidate does not match the entered candidate name.');
  }
  const [row] = await rows('SELECT * FROM hrms.resume_position_criteria WHERE id=$1 AND deleted_at IS NULL',[position]);
  if (!row) missing('Existing job position not found.');
  const criteria = criteriaSnapshot(row);
  const digest = hash(file.bytes);
  const requestHash = hash(JSON.stringify([name,candidateId,position,digest,criteria]));
  const [prior] = await rows('SELECT id,created_by,request_hash,stage FROM hrms.resume_matching_results WHERE id=$1 OR (created_by=$2 AND request_hash=$3)',[id,req.user.id,requestHash]);
  if (prior) {
    if (prior.created_by !== req.user.id || prior.request_hash !== requestHash) throw new HttpError(409,'Request ID was used with different information. Start a new analysis.');
    return res.json({ id:prior.id,stage:prior.stage });
  }
  await assertResumeBucket();
  await callAI('/health');
  const path = newResumePath(id, file.extension);
  const inserted = await execute(`INSERT INTO hrms.resume_matching_results
    (id,candidate_id,candidate_name,position_id,criteria_snapshot,resume_storage_path,resume_filename,resume_mime,resume_sha256,request_hash,created_by,stage)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'uploading') ON CONFLICT DO NOTHING`,
  [id,candidateId,name,position,JSON.stringify(criteria),path,file.name,file.mime,digest,requestHash,req.user.id]);
  if (!inserted) {
    const [duplicate] = await rows('SELECT id,stage FROM hrms.resume_matching_results WHERE created_by=$1 AND request_hash=$2',[req.user.id,requestHash]);
    if (!duplicate) throw new HttpError(409,'Request is already in use. Start a new analysis.');
    return res.status(202).json(duplicate);
  }
  try {
    await putResume(path,file.bytes,file.mime);
    await execute("UPDATE hrms.resume_matching_results SET storage_ready=TRUE,stage='queued',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[id]);
  } catch {
    // Keep uploading reservation: the worker safely cleans up uncertain uploads after ten minutes.
    throw new HttpError(503,'Resume upload/save could not complete. Check Recent analyses before retrying; the interrupted upload will be cleaned up.');
  }
  res.status(202).json({ id,stage:'queued' });
});
