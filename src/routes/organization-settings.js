import { Router } from 'express';
import { execute, insertId, rows } from '../config/db.js';
import { requireHR } from '../middleware/auth.js';
import { text, invalid, missing, HttpError, integer } from '../utils/validation.js';

export const organizationSettings = Router();
organizationSettings.use(requireHR);

organizationSettings.get('/', async (req, res) => {
  const departments = await rows('SELECT id, name FROM hrms.departments ORDER BY name');
  const designations = await rows('SELECT id, department_id, name FROM hrms.designations ORDER BY name');
  res.json({ departments, designations });
});

organizationSettings.post('/departments', async (req, res) => {
  const name = text(req.body?.name, 'Department', { max: 120 });
  const [existing] = await rows('SELECT id, name FROM hrms.departments WHERE lower(name)=lower($1)', [name]);
  if (existing) throw new HttpError(409, 'This department already exists.');
  const id = await insertId('INSERT INTO hrms.departments (name) VALUES ($1)', [name]);
  res.status(201).json({ id, name });
});

organizationSettings.patch('/departments/:id', async (req, res) => {
  const id = integer(req.params.id, 'department ID');
  const name = text(req.body?.name, 'Department', { max: 120 });
  const [existing] = await rows('SELECT id FROM hrms.departments WHERE lower(name)=lower($1) AND id<>$2', [name, id]);
  if (existing) throw new HttpError(409, 'This department already exists.');
  if (!await execute('UPDATE hrms.departments SET name=$1 WHERE id=$2', [name, id])) missing('Department not found.');
  res.json({ id, name });
});

organizationSettings.delete('/departments/:id', async (req, res) => {
  const id = integer(req.params.id, 'department ID');
  if (!await execute('DELETE FROM hrms.departments WHERE id=$1', [id])) missing('Department not found.');
  res.sendStatus(204);
});

organizationSettings.post('/designations', async (req, res) => {
  const departmentId = Number(req.body?.department_id);
  if (!Number.isSafeInteger(departmentId) || departmentId < 1) invalid('Select a department first.');
  const name = text(req.body?.name, 'Designation', { max: 120 });
  const [department] = await rows('SELECT id FROM hrms.departments WHERE id=$1', [departmentId]);
  if (!department) invalid('Choose an existing department.');
  const [existing] = await rows('SELECT id FROM hrms.designations WHERE department_id=$1 AND lower(name)=lower($2)', [departmentId, name]);
  if (existing) throw new HttpError(409, 'This designation already exists in the selected department.');
  const id = await insertId('INSERT INTO hrms.designations (department_id, name) VALUES ($1,$2)', [departmentId, name]);
  res.status(201).json({ id, department_id: departmentId, name });
});

organizationSettings.patch('/designations/:id', async (req, res) => {
  const id = integer(req.params.id, 'designation ID');
  const departmentId = integer(req.body?.department_id, 'department');
  const name = text(req.body?.name, 'Designation', { max: 120 });
  const [department] = await rows('SELECT id FROM hrms.departments WHERE id=$1', [departmentId]);
  if (!department) invalid('Choose an existing department.');
  const [existing] = await rows('SELECT id FROM hrms.designations WHERE department_id=$1 AND lower(name)=lower($2) AND id<>$3', [departmentId, name, id]);
  if (existing) throw new HttpError(409, 'This designation already exists in the selected department.');
  if (!await execute('UPDATE hrms.designations SET department_id=$1, name=$2 WHERE id=$3', [departmentId, name, id])) missing('Designation not found.');
  res.json({ id, department_id: departmentId, name });
});

organizationSettings.delete('/designations/:id', async (req, res) => {
  const id = integer(req.params.id, 'designation ID');
  if (!await execute('DELETE FROM hrms.designations WHERE id=$1', [id])) missing('Designation not found.');
  res.sendStatus(204);
});
