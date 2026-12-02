import { rows } from '../config/db.js';
import { HttpError } from '../utils/validation.js';

// Call after locking the employee row, which resignation updates also lock.
export async function requireActiveEmployee(employeeId, connection, message) {
  const exited = await rows(
    "SELECT id FROM hrms.resignations WHERE employee_id=$1 AND handover='Complete' AND assets='Complete' LIMIT 1",
    [employeeId], connection
  );
  if (exited.length) throw new HttpError(409, message);
}
