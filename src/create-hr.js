import { db, execute } from './config/db.js';
import { hashPassword } from './services/credentials.js';
import { mobile, text } from './utils/validation.js';

try {
  const name = text(process.env.HR_NAME, 'HR_NAME');
  const phone = mobile(process.env.HR_MOBILE, 'HR_MOBILE');
  const password = await hashPassword(process.env.HR_PASSWORD);
  await execute("INSERT INTO hrms.users (name, mobile, password_hash, role) VALUES ($1, $2, $3, 'HR')", [name, phone, password]);
  console.log('HR login created.');
} catch (error) {
  console.error(['ER_DUP_ENTRY', '23505'].includes(error.code) ? 'That mobile number already has an account.' :
    error.status ? error.message : `Could not create the HR login (${error.code || 'database error'}).`);
  process.exitCode = 1;
} finally {
  await db.end();
}
