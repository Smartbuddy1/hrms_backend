import { Router } from 'express';
import { execute, insertId, placeholders, rows, transaction } from '../config/db.js';
import { isHR, requireEmployeeAccess, requireHR } from '../middleware/auth.js';
import { candidateFiles, checklistFor, documents, personalFiles, visibleToEmployee } from '../services/checklist.js';
import { queueObjectDeletion, storeDocument } from '../services/document-storage.js';
import { checkStorageConfiguration, readObject } from '../services/s3.js';
import { extractWord, validateUpload, wordMimeType } from '../services/uploads.js';
import { HttpError, invalid, integer, missing } from '../utils/validation.js';

export const files = Router();
files.get('/upload-readiness', requireHR, async (req, res) => {
  await checkStorageConfiguration();
  res.json({ configured: true });
});
const metadata = `p.id, p.kind, p.slot, p.file_name, p.mime_type, p.uploaded_at, p.uploaded_by, u.name AS uploader`;
const owners = {
  employee: { table: 'employees', column: 'employee_id', label: 'Employee' },
  candidate: { table: 'candidates', column: 'candidate_id', label: 'Candidate' },
};

function restrictFile(user, file) {
  if (!file || (!isHR(user) && (file.employee_id !== user.employee_id || !visibleToEmployee.includes(file.kind)))) {
    missing('Document not found.');
  }
}

files.get('/employees/:id', async (req, res) => {
  const id = integer(req.params.id, 'employee');
  requireEmployeeAccess(req.user, id);
  const [employee] = await rows('SELECT id, previous_employment, pf_applicable, esic_applicable FROM hrms.employees WHERE id = $1', [id]);
  if (!employee) missing('Employee not found.');
  const hr = isHR(req.user);
  const definitions = hr ? documents : documents.filter(document => document.employeeVisible);
  const kinds = definitions.concat(hr ? personalFiles : []).map(document => document.kind);
  const current = await rows(`SELECT ${metadata} FROM hrms.private_files p JOIN hrms.users u ON u.id = p.uploaded_by
    WHERE p.employee_id = $1 AND p.kind IN (${placeholders(kinds.length, 1).join(', ')})
    ORDER BY p.slot`, [id, ...kinds]);
  const checklist = checklistFor(employee, current, definitions);
  res.json({
    checklist: hr ? checklist : checklist.filter(item => item.files.length),
    personal: hr ? checklistFor(employee, current, personalFiles) : [],
  });
});

async function createAttachment(owner, id, definition, file, uploader) {
  return storeDocument(file, async (key, connection) => {
    if (!(await rows(`SELECT id FROM hrms.${owner.table} WHERE id = $1 FOR UPDATE`, [id], connection)).length) missing(owner.label + ' not found.');
    const existing = await rows(`SELECT slot FROM hrms.private_files WHERE ${owner.column} = $1 AND kind = $2`, [id, definition.kind], connection);
    const occupied = new Set(existing.map(record => record.slot));
    let slot = 1;
    while (occupied.has(slot)) slot++;
    if (slot > definition.max) throw new HttpError(409, `${definition.label} allows up to ${definition.max} file(s). Replace or delete an existing file.`);
    return insertId(`INSERT INTO hrms.private_files (${owner.column}, kind, slot, file_name, mime_type, object_key, uploaded_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7)`, [id, definition.kind, slot, file.file_name, file.mime_type, key, uploader], connection);
  });
}

files.post('/employees/:id/:kind', requireHR, async (req, res) => {
  const id = integer(req.params.id, 'employee');
  const definition = [...documents, ...personalFiles].find(document => document.kind === req.params.kind);
  if (!definition) invalid('Choose a valid document type.');
  const file = await validateUpload(req, definition.imagesOnly ? 'image' : 'onboarding');
  const fileId = await createAttachment(owners.employee, id, definition, file, req.user.id);
  res.status(201).json({ id: fileId });
});

files.post('/candidates/:id/:kind', requireHR, async (req, res) => {
  const id = integer(req.params.id, 'candidate');
  const definition = candidateFiles.find(document => document.route === req.params.kind);
  if (!definition) invalid('Choose a valid candidate document type.');
  const file = await validateUpload(req, definition.uploadType);
  const fileId = await createAttachment(owners.candidate, id, definition, file, req.user.id);
  res.status(201).json({ id: fileId });
});

files.put('/:id', requireHR, async (req, res) => {
  const id = integer(req.params.id, 'document');
  const [existing] = await rows('SELECT kind FROM hrms.private_files WHERE id = $1', [id]);
  restrictFile(req.user, existing);
  const type = candidateFiles.find(document => document.kind === existing.kind)?.uploadType
    ?? (personalFiles.some(document => document.kind === existing.kind) ? 'image' : 'onboarding');
  const file = await validateUpload(req, type);
  await storeDocument(file, async (key, connection) => {
    const [current] = await rows('SELECT object_key FROM hrms.private_files WHERE id = $1 FOR UPDATE', [id], connection);
    if (!current) missing('Document not found.');
    await execute(`UPDATE hrms.private_files SET file_name = $1, mime_type = $2, object_key = $3, content = NULL,
      preview_text = NULL, uploaded_at = CURRENT_TIMESTAMP, uploaded_by = $4 WHERE id = $5`,
    [file.file_name, file.mime_type, key, req.user.id, id], connection);
    await queueObjectDeletion(current.object_key, connection);
    return id;
  });
  res.json({ id });
});

files.delete('/:id', requireHR, async (req, res) => {
  const id = integer(req.params.id, 'document');
  await transaction(async connection => {
    const [file] = await rows('SELECT object_key FROM hrms.private_files WHERE id = $1 FOR UPDATE', [id], connection);
    if (!file) missing('Document not found.');
    await execute('DELETE FROM hrms.private_files WHERE id = $1', [id], connection);
    await queueObjectDeletion(file.object_key, connection);
  });
  res.sendStatus(204);
});

files.get('/:id/:action', async (req, res) => {
  const action = req.params.action;
  if (!['view', 'download'].includes(action)) missing('Document action not found.');
  const id = integer(req.params.id, 'document');
  const scope = isHR(req.user) ? '' : ' AND employee_id = $2 AND kind IN (' + placeholders(visibleToEmployee.length, 2).join(', ') + ')';
  const params = scope ? [id, req.user.employee_id, ...visibleToEmployee] : [id];
  const [file] = await rows(`SELECT employee_id, kind, file_name, mime_type, preview_text, content, object_key FROM hrms.private_files WHERE id = $1${scope}`, params);
  restrictFile(req.user, file);
  const wordPreview = action === 'view' && wordMimeType(file.mime_type);
  if (wordPreview && file.preview_text !== null) return res.json({ text: file.preview_text });
  const content = file.object_key ? await readObject(file.object_key) : file.content;
  if (wordPreview) {
    return res.json({ text: await extractWord(content) });
  }
  if (action === 'download') res.attachment(file.file_name);
  return res.type(file.mime_type).send(content);
});
