import { Router } from 'express';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { execute, insertId, placeholders, rows, transaction } from '../config/db.js';
import { requireHR } from '../middleware/auth.js';
import { hashPassword } from '../services/credentials.js';
import { todayInIndia } from '../services/calendar.js';
import { queueObjectDeletion } from '../services/document-storage.js';
import { checked, choice, date, email, employeeFullName, integer, invalid, missing, text } from '../utils/validation.js';

export const employees = Router();
employees.use(requireHR);

const detailFields = `employee_number, full_name, designation, department, joining_date, mobile, emergency_contact,
  email, current_address, permanent_address, father_name, mother_name, marital_status, spouse_name,
  aadhaar_encrypted, declaration`.split(',').map(field => field.trim());
const optionalFields = {
  birth_date: value => {
    const birthDate = date(value, 'Birth date');
    if (birthDate > todayInIndia()) invalid('Birth date cannot be in the future.');
    return birthDate;
  },
  casual_leave_allowance: value => integer(value,'annual casual leave allowance',{min:0,max:366}),
  paid_leave_allowance: value => integer(value,'annual paid leave allowance',{min:0,max:366}),
  signature_date: value => date(value, 'Signature date', false),
  previous_employment: value => checked(value, 'Previous employment'),
  pf_applicable: value => checked(value, 'PF applicability'),
  esic_applicable: value => checked(value, 'ESIC applicability'),
};
const fields = [...detailFields, ...Object.keys(optionalFields)];

function aadhaarKey() {
  const value = process.env.AADHAAR_KEY;
  if (!value || !/^[a-f\d]{64}$/i.test(value)) {
    throw Object.assign(new Error('AADHAAR_KEY must contain 64 hexadecimal characters.'), { code: 'HRMS_AADHAAR_KEY' });
  }
  return Buffer.from(value, 'hex');
}

export function validateEmployeeConfiguration() {
  aadhaarKey();
}

function employeeDigits(value, length, label, required = true) {
  const input = text(value, label, { required });
  if (input !== null && (value.length !== length || !/^[0-9]+$/.test(value))) {
    invalid(`${label} must be exactly ${length} digits.`);
  }
  return input;
}

function encryptAadhaar(value, required) {
  const input = employeeDigits(value, 12, 'Aadhaar number', required);
  if (input === null) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', aadhaarKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(input, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

function decryptAadhaar(value) {
  if (!value) return null;
  const decipher = createDecipheriv('aes-256-gcm', aadhaarKey(), value.subarray(0, 12));
  decipher.setAuthTag(value.subarray(12, 28));
  return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8');
}

function employeePayload(body, creating, worker) {
  const required = creating && !worker;
  if (!worker && body.declaration !== true) invalid('Confirm the declaration before saving.');
  const marital = choice(body.marital_status, 'Marital status', ['Married', 'Unmarried'], false);
  return [
    text(body.employee_number, 'Employee ID', { max: 40, required: !worker }),
    employeeFullName(body.full_name, !worker),
    text(body.designation, 'Designation', { max: 120, required: !worker }),
    text(body.department, 'Department', { max: 120, required: !worker }),
    date(body.joining_date, 'Joining date', !worker),
    employeeDigits(body.mobile, 10, 'Mobile number', !worker),
    employeeDigits(body.emergency_contact, 10, 'Emergency contact number', false),
    email(body.email, false),
    text(body.current_address, 'Current address', { required, max: 2000 }),
    text(body.permanent_address, 'Permanent address', { required, max: 2000 }),
    text(body.father_name, "Father's name", { required: false }),
    text(body.mother_name, "Mother's name", { required: false }),
    marital,
    marital === 'Married' ? text(body.spouse_name, 'Spouse name', { required }) : null,
    encryptAadhaar(body.aadhaar_number, required),
    checked(body.declaration, 'Declaration'),
  ];
}

employees.get('/', async (req, res) => {
  const records = await rows(`SELECT e.id, e.record_type, e.employee_number, e.full_name, e.designation, e.department, e.joining_date, e.paid_leave_allowance, e.casual_leave_allowance,
    EXISTS(SELECT 1 FROM hrms.resignations r WHERE r.employee_id=e.id AND r.handover='Complete' AND r.assets='Complete') AS resigned
    FROM hrms.employees e ORDER BY resigned, e.full_name, e.id`);
  res.json(records);
});

employees.get('/next-id', async (req, res) => {
  const [record] = await rows(`SELECT (COALESCE(MAX(employee_number::NUMERIC), 0) + 1)::TEXT AS employee_number
    FROM hrms.employees WHERE employee_number COLLATE "C" ~ '^[0-9]+$'`);
  res.json(record);
});

employees.get('/:id', async (req, res) => {
  const [record] = await rows(`SELECT e.id, e.record_type, e.${fields.join(', e.')}, (u.id IS NOT NULL) AS has_login
    FROM hrms.employees e LEFT JOIN hrms.users u ON u.employee_id = e.id WHERE e.id = $1`, [integer(req.params.id, 'employee')]);
  if (!record) missing('Employee not found.');
  const { aadhaar_encrypted, ...profile } = record;
  res.json({ ...profile, aadhaar_number: decryptAadhaar(aadhaar_encrypted) });
});

async function saveEmployee(req, res) {
  const id = req.params.id ? integer(req.params.id, 'employee') : null;
  const body = req.body ?? {};
  const passwordHash = body.password == null || body.password === '' ? null : await hashPassword(body.password);
  const employeeId = await transaction(async connection => {
    let savedId = id;
    let recordType = body.record_type ?? 'Employee';
    if (id) {
      const [person] = await rows('SELECT record_type FROM hrms.employees WHERE id = $1 FOR UPDATE', [id], connection);
      if (!person) missing('Employee not found.');
      if (body.record_type !== undefined && body.record_type !== person.record_type) invalid('Record type cannot be changed.');
      recordType = person.record_type;
    }
    choice(recordType, 'Record type', ['Employee', 'Worker', 'Intern']);
    const worker = recordType === 'Worker';
    const leaveAllowanceFields = ['paid_leave_allowance', 'casual_leave_allowance'];
    const options = Object.entries(optionalFields).filter(([field]) =>
      Object.hasOwn(body, field) || (!worker && id === null && field === 'birth_date') ||
      (id === null && leaveAllowanceFields.includes(field)));
    const writeFields = [...detailFields, ...options.map(([field]) => field)];
    const values = employeePayload(body, id === null, worker);
    const [ , name, , , , phone] = values;
    for (const [field, parse] of options) {
      const value = body[field];
      if (field === 'birth_date' && (value == null || value === '')) values.push(null);
      else if (leaveAllowanceFields.includes(field) && (value == null || value === '')) values.push(0);
      else values.push(parse(value));
    }
    if (id) {
      const assignments = writeFields.map((field, index) => field + ' = $' + (index + 1));
      await execute(`UPDATE hrms.employees SET ${assignments.join(', ')} WHERE id = $${writeFields.length + 1}`, [...values, id], connection);
    } else {
      writeFields.push('record_type');
      values.push(recordType);
      savedId = await insertId(`INSERT INTO hrms.employees (${writeFields.join(', ')}) VALUES (${placeholders(writeFields.length).join(', ')})`,
        values, connection);
    }
    const [account] = await rows('SELECT id, mobile FROM hrms.users WHERE employee_id = $1', [savedId], connection);
    if ((account || passwordHash) && (!name || !phone)) invalid('A login account requires a name and mobile number.');
    if (account) {
      await execute('UPDATE hrms.users SET mobile = $1, name = $2, password_hash = COALESCE($3, password_hash) WHERE id = $4',
        [phone, name, passwordHash, account.id], connection);
      if (passwordHash || account.mobile !== phone) await execute('DELETE FROM hrms.sessions WHERE user_id = $1', [account.id], connection);
    } else if (passwordHash) {
      await execute("INSERT INTO hrms.users (employee_id, mobile, name, role, password_hash) VALUES ($1, $2, $3, 'Employee', $4)",
        [savedId, phone, name, passwordHash], connection);
    }
    return savedId;
  });
  res.status(id ? 200 : 201).json({ id: employeeId });
}

employees.post('/', saveEmployee);
employees.put('/:id', saveEmployee);

employees.delete('/:id', async (req, res) => {
  const id = integer(req.params.id, 'employee');
  if (req.body?.confirmations !== 3) invalid('Complete all three delete confirmations.');
  await transaction(async connection => {
    if (!(await rows('SELECT id FROM hrms.employees WHERE id = $1 FOR UPDATE', [id], connection)).length) missing('Employee not found.');
    const accounts = await rows('SELECT id, role FROM hrms.users WHERE employee_id = $1 FOR UPDATE', [id], connection);
    if (accounts.some(user => user.role !== 'Employee')) invalid('An HR or Admin account cannot be deleted from Employee Master.');
    for (const account of accounts) {
      const otherFiles = await rows('SELECT id FROM hrms.private_files WHERE uploaded_by = $1 AND (employee_id IS NULL OR employee_id <> $2) LIMIT 1', [account.id, id], connection);
      if (otherFiles.length) invalid('This employee uploaded documents for other records. Reassign those documents before deleting the employee.');
    }
    const files = await rows('SELECT object_key FROM hrms.private_files WHERE employee_id = $1 FOR UPDATE', [id], connection);
    for (const file of files) await queueObjectDeletion(file.object_key, connection);
    await execute('DELETE FROM hrms.private_files WHERE employee_id = $1', [id], connection);
    await execute('DELETE FROM hrms.leave_records WHERE employee_id = $1', [id], connection);
    await execute('DELETE FROM hrms.od_records WHERE employee_id = $1', [id], connection);
    for (const account of accounts) {
      await execute('DELETE FROM hrms.sessions WHERE user_id = $1', [account.id], connection);
      await execute('DELETE FROM hrms.users WHERE id = $1', [account.id], connection);
    }
    await execute('DELETE FROM hrms.employees WHERE id = $1', [id], connection);
  });
  res.sendStatus(204);
});
