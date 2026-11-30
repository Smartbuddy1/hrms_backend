import { Router } from 'express';
import { execute, insertId, rows, saveInterviewFeedback, transaction } from '../config/db.js';
import { queueObjectDeletion } from '../services/document-storage.js';
import { requireHR } from '../middleware/auth.js';
import { candidateFiles, checklistFor } from '../services/checklist.js';
import { choice, date, email, integer, invalid, missing, text } from '../utils/validation.js';

export const rejectionReasons = [
  'Lack of Technical Knowledge', 'Poor Communication Skills', 'Insufficient Experience',
  'Lack of Required Skills', 'Salary Expectation Too High', 'Not Suitable for Job Role',
  'Poor Problem-Solving Skills', 'Lack of Confidence', 'Qualification Not Matching', 'Other',
];

export const recruitment = Router();
recruitment.use(requireHR);

recruitment.get('/', async (req, res) => {
  const records = await rows(`SELECT c.*, f.result, p.id AS resume_id,
    p.file_name AS resume_name, p.mime_type AS resume_type, p.uploaded_at AS resume_uploaded_at, u.name AS resume_uploader
    FROM hrms.candidates c LEFT JOIN hrms.interview_feedback f ON f.candidate_id = c.id
    LEFT JOIN hrms.private_files p ON p.candidate_id = c.id AND p.kind = 'candidate_resume'
    LEFT JOIN hrms.users u ON u.id = p.uploaded_by
    ORDER BY c.interview_date DESC, c.id DESC`);
  res.json({ records, rejectionReasons });
});

recruitment.get('/:id', async (req, res) => {
  const id = integer(req.params.id, 'candidate');
  const [candidate] = await rows('SELECT * FROM hrms.candidates WHERE id = $1', [id]);
  if (!candidate) missing('Candidate not found.');
  const [feedback] = await rows('SELECT * FROM hrms.interview_feedback WHERE candidate_id = $1', [id]);
  const attachments = await rows(`SELECT p.id, p.kind, p.slot, p.file_name, p.mime_type, p.uploaded_at, u.name AS uploader
    FROM hrms.private_files p JOIN hrms.users u ON p.uploaded_by = u.id WHERE p.candidate_id = $1 ORDER BY p.slot`, [id]);
  const [resume] = attachments.filter(file => file.kind === 'candidate_resume');
  const documents = checklistFor({}, attachments, candidateFiles.filter(file => file.kind !== 'candidate_resume'));
  res.json({ candidate, feedback: feedback || null, resume: resume || null, documents, rejectionReasons });
});

async function saveCandidate(req, res) {
  const body = req.body ?? {};
  const phone = text(body.mobile, 'Mobile number', { max: 10 });
  if (!/^[0-9]{10}$/.test(phone)) invalid('Enter exactly 10 digits for the mobile number.');
  const values = [
    text(body.full_name, 'Candidate name'), phone, email(body.email),
    text(body.designation, 'Applied designation', { max: 120 }), text(body.department, 'Department', { max: 120 }),
    date(body.interview_date, 'Interview date'),
  ];
  if (req.params.id) {
    const id = integer(req.params.id, 'candidate');
    const changed = await execute(`UPDATE hrms.candidates SET full_name = $1, mobile = $2, email = $3, designation = $4,
      department = $5, interview_date = $6 WHERE id = $7`, [...values, id]);
    if (!changed) missing('Candidate not found.');
    return res.json({ id });
  }
  const id = await insertId(`INSERT INTO hrms.candidates (full_name, mobile, email, designation, department, interview_date)
    VALUES ($1, $2, $3, $4, $5, $6)`, values);
  res.status(201).json({ id });
}

recruitment.post('/', saveCandidate);
recruitment.put('/:id', saveCandidate);

recruitment.delete('/:id', async (req, res) => {
  const id = integer(req.params.id, 'candidate');
  await transaction(async connection => {
    if (!(await rows('SELECT id FROM hrms.candidates WHERE id = $1 FOR UPDATE', [id], connection)).length) missing('Candidate not found.');
    const documents = await rows('SELECT object_key FROM hrms.private_files WHERE candidate_id = $1 FOR UPDATE', [id], connection);
    for (const document of documents) await queueObjectDeletion(document.object_key, connection);
    await execute('DELETE FROM hrms.private_files WHERE candidate_id = $1', [id], connection);
    await execute('DELETE FROM hrms.interview_feedback WHERE candidate_id = $1', [id], connection);
    await execute('DELETE FROM hrms.candidates WHERE id = $1', [id], connection);
  });
  res.sendStatus(204);
});

recruitment.put('/:id/feedback', async (req, res) => {
  const id = integer(req.params.id, 'candidate');
  const body = req.body ?? {};
  const result = choice(body.result, 'interview result', ['Selected', 'Rejected', 'Hold']);
  const reason = result === 'Rejected' ? choice(body.rejection_reason, 'rejection reason', rejectionReasons) : null;
  const explanation = reason === 'Other' ? text(body.other_explanation, 'Other rejection reason', { max: 3000 }) : null;
  const rating = (value, label) => integer(value, label, { min: 1, max: 5 });
  const values = [
    id, date(body.interview_date, 'Interview date'), text(body.interviewer, 'Interviewer name'),
    rating(body.technical, 'technical skills rating'), rating(body.communication, 'communication skills rating'),
    rating(body.experience, 'experience rating'), text(body.overall_feedback, 'Overall feedback', { max: 5000 }),
    text(body.remarks, 'Remarks', { required: false, max: 5000 }), result, reason, explanation,
  ];
  if (!(await rows('SELECT id FROM hrms.candidates WHERE id = $1', [id])).length) missing('Candidate not found.');
  await saveInterviewFeedback([
    'candidate_id', 'interview_date', 'interviewer', 'technical', 'communication', 'experience',
    'overall_feedback', 'remarks', 'result', 'rejection_reason', 'other_explanation',
  ], values);
  res.json({ id });
});
