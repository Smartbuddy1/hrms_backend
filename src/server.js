import express from 'express';
import { db, rows } from './config/db.js';
import { authenticate } from './middleware/auth.js';
import { auth } from './routes/auth.js';
import { attendance } from './routes/attendance.js';
import { dashboard } from './routes/dashboard.js';
import { employees, validateEmployeeConfiguration } from './routes/employees.js';
import { organizationSettings } from './routes/organization-settings.js';
import { files } from './routes/files.js';
import { recruitment } from './routes/recruitment.js';
import { resignations } from './routes/resignations.js';
import { resumeMatching } from './routes/resume-matching.js';
import { medicalLeave } from './routes/medical-leave.js';
import { publicMedicalLeave } from './routes/public-medical-leave.js';
import { startResumeWorker } from './services/resume-worker.js';
import { startObjectCleanup } from './services/document-storage.js';
import { validateJwtConfiguration } from './services/session-jwt.js';
import { HttpError } from './utils/validation.js';

const app = express();
app.disable('x-powered-by');
const origins = new Set((process.env.FRONTEND_ORIGINS || 'http://localhost:5175,http://127.0.0.1:5175').split(',').map(origin => origin.trim()));
app.use('/api', (req, res, next) => {
  res.set({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  });
  res.vary('Origin');
  const origin = req.get('origin');
  if (origin) {
    if (!origins.has(origin)) throw new HttpError(403, 'This frontend origin is not allowed.');
    res.set({
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    });
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '64kb' }));
app.get('/api/health', async (req, res) => {
  await rows('SELECT 1');
  res.json({ status: 'ok' });
});
app.use('/api/auth', auth);
app.use('/api/public/medical-leave', publicMedicalLeave);
app.use('/api', authenticate);
app.get('/api/profile', async (req, res) => {
  const [profile] = await rows(`SELECT id, employee_number, full_name, mobile, designation, department, joining_date
    FROM hrms.employees WHERE id = $1`, [req.user.employee_id]);
  if (!profile) throw new HttpError(404, 'Employee profile not found.');
  res.json(profile);
});
app.use('/api/dashboard', dashboard);
app.use('/api/employees', employees);
app.use('/api/settings/organization', organizationSettings);
app.use('/api/recruitment', recruitment);
app.use('/api/resignations', resignations);
app.use('/api/resume-matching', resumeMatching);
app.use('/api/medical-leave', medicalLeave);
app.use('/api/files', files);
app.use('/api', attendance);
app.use((req, res) => res.status(404).json({ message: 'Page not found.' }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) return res.status(error.status).json({ message: error.message });
  if (['ER_DUP_ENTRY', '23505'].includes(error.code)) {
    return res.status(409).json({ message: 'A matching record already exists. Open the existing record to make changes.' });
  }
  if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON.' });
  if (error.type === 'entity.too.large') return res.status(413).json({ message: 'Request is too large.' });
  if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT', '40P01', '55P03', '40001'].includes(error.code)) {
    return res.status(409).json({ message: 'Another update is in progress. Please try again.' });
  }
  console.error('Request failed', req.method, error.code || error.name);
  res.status(500).json({ message: 'The server could not complete this request.' });
});

try {
  validateEmployeeConfiguration();
  validateJwtConfiguration();
  await rows('SELECT 1 FROM hrms.employees LIMIT 1');
  await rows('SELECT object_key FROM hrms.private_files LIMIT 0');
  await rows('SELECT object_key FROM hrms.s3_cleanup LIMIT 0');
  const port = Number(process.env.PORT || 5005);
  const host = process.env.HOST || '127.0.0.1';
  const server = app.listen(port, host, () => console.log(`Aarya HRMS API listening at http://${host}:${port}`));
  const stopCleanup = startObjectCleanup();
  const stopResumeWorker = startResumeWorker();
  const shutdown = () => server.close(() => {
    void Promise.all([stopCleanup(), stopResumeWorker()]).then(() => db.end()).then(() => process.exit(0));
  });
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  if (error.code === 'HRMS_AADHAAR_KEY') {
    console.error('Could not start HRMS. Set AADHAAR_KEY in backend/.env. Use the existing key for existing employee data.');
  } else if (error.code === 'HRMS_JWT_SECRET') {
    console.error('Could not start HRMS. Set a 64-character hexadecimal JWT_SECRET in backend/.env.');
  } else if (['CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID'].includes(error.code)) {
    console.error('Could not start HRMS. The PostgreSQL TLS certificate has expired or is not yet valid. Renew the database certificate and update DATABASE_SSL_CA_FILE if needed. Keep TLS verification enabled.');
  } else if (error.code === 'ECONNREFUSED') {
    console.error('Could not start HRMS. The database configured in backend/.env refused the connection. Start that database, then restart the backend.');
  } else {
    console.error(`Could not start HRMS (${error.code || error.name}). Check database settings and apply the schema for the selected database.`);
  }
  await db.end();
  process.exitCode = 1;
}


