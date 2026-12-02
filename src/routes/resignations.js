import { Router } from 'express';
import { execute, insertId, rows, transaction } from '../config/db.js';
import { requireHR } from '../middleware/auth.js';
import { requireActiveEmployee } from '../services/employee-status.js';
import { choice, date, integer, invalid, missing, HttpError } from '../utils/validation.js';
export const resignations = Router();
resignations.use(requireHR);
const statuses = ['Pending', 'In progress', 'Complete'];
resignations.get('/', async (req, res) => {
  res.json(await rows(`SELECT r.*, e.full_name, e.employee_number,
    COALESCE(h.full_name, r.handover_to_name) AS handover_to_display FROM hrms.resignations r
    JOIN hrms.employees e ON e.id = r.employee_id
    LEFT JOIN hrms.employees h ON h.id = r.handover_to_id ORDER BY r.received DESC, r.id DESC`));
});
resignations.post('/', async (req, res) => {
  const body = req.body || {};
  const employee = integer(body.employee_id, 'employee');
  const editId = body.id == null ? null : integer(body.id, 'resignation');
  const recipient = integer(body.handover_to_id, 'handover recipient');
  if (recipient === employee) invalid('Select another employee for Handover to.');
  const received = date(body.received, 'Resignation received');
  const proposed = date(body.proposed, 'Proposed last working day');
  const confirmed = date(body.confirmed, 'Confirmed last working day');
  if (proposed < received || confirmed < received) invalid('Last working days must be on or after the resignation received date.');
  const handover = choice(body.handover, 'handover status', statuses);
  const assets = choice(body.assets, 'asset clearance', statuses);
  const id = await transaction(async connection => {
    const people = await rows('SELECT id, full_name FROM hrms.employees WHERE id IN ($1, $2) ORDER BY id FOR UPDATE', [employee, recipient], connection);
    if (!people.some(person => person.id === employee)) missing('Employee not found.');
    const receiver = people.find(person => person.id === recipient);
    if (!receiver) invalid('Select a current employee for Handover to.');
    await requireActiveEmployee(recipient, connection, 'This handover recipient has completed their exit. Select a current employee.');
    const existing = await rows('SELECT id FROM hrms.resignations WHERE employee_id = $1', [employee], connection);
    if (editId != null) {
      if (!existing.some(record => String(record.id) === String(editId))) missing('Resignation not found for this employee.');
      await execute('UPDATE hrms.resignations SET proposed = $1, confirmed = $2, handover = $3, assets = $4, handover_to_id = $5, handover_to_name = $6, received = $8, updated_at = CURRENT_TIMESTAMP WHERE id = $7',
        [proposed, confirmed, handover, assets, recipient, receiver.full_name, editId, received], connection);
      return editId;
    }
    if (existing.length) throw new HttpError(409, 'This employee already has a resignation. Use Load record to update it.');
    return insertId('INSERT INTO hrms.resignations (employee_id, received, proposed, confirmed, handover, assets, handover_to_id, handover_to_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [employee, received, proposed, confirmed, handover, assets, recipient, receiver.full_name], connection);
  });
  res.json({ id });
});
