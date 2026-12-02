import { execute, rows, transaction } from '../config/db.js';
import { newObjectKey, readObject, removeObject, storageConfigured, uploadObject } from './s3.js';
import { HttpError } from '../utils/validation.js';

const later = milliseconds => new Date(Date.now() + milliseconds);

export async function queueObjectDeletion(key, connection) {
  if (!key) return;
  await execute('INSERT INTO hrms.s3_cleanup (object_key, delete_after) VALUES ($1, $2)', [key, later(60000)], connection);
}

export async function storeDocument(file, saveMetadata, { verify = false } = {}) {
  const key = newObjectKey();
  // A committed cleanup record covers uploads interrupted before the metadata transaction commits.
  await execute('INSERT INTO hrms.s3_cleanup (object_key, delete_after) VALUES ($1, $2)', [key, later(15 * 60000)]);
  try {
    return await transaction(async connection => {
      const [reservation] = await rows('SELECT object_key FROM hrms.s3_cleanup WHERE object_key = $1 FOR UPDATE', [key], connection);
      if (!reservation) throw new HttpError(503, 'The upload session expired. Try again.');
      const result = await saveMetadata(key, connection);
      if (result !== null) {
        await uploadObject(key, file);
        if (verify && !(await readObject(key)).equals(file.content)) throw new Error('S3 file verification failed.');
      }
      await execute('DELETE FROM hrms.s3_cleanup WHERE object_key = $1', [key], connection);
      return result;
    });
  } catch (error) {
    // The reservation is already gone if the transaction committed despite a lost connection.
    await execute('UPDATE hrms.s3_cleanup SET delete_after = CURRENT_TIMESTAMP WHERE object_key = $1', [key])
      .catch(() => console.warn('Could not expedite S3 cleanup.'));
    throw error;
  }
}

export async function drainObjectCleanup() {
  if (!storageConfigured()) return;
  for (let index = 0; index < 20; index++) {
    const worked = await transaction(async connection => {
      const [pending] = await rows(`SELECT object_key FROM hrms.s3_cleanup WHERE delete_after <= CURRENT_TIMESTAMP
        ORDER BY delete_after LIMIT 1 FOR UPDATE SKIP LOCKED`, [], connection);
      if (!pending) return false;
      const key = pending.object_key;
      const [referenced] = await rows(`SELECT 1 FROM hrms.private_files WHERE object_key=$1
        UNION ALL SELECT 1 FROM hrms.medical_leave_requests WHERE report_object_key=$1
        UNION ALL SELECT 1 FROM hrms.resume_matching_results WHERE resume_storage_path=$1 LIMIT 1`, [key], connection);
      if (!referenced) {
        try {
          await removeObject(key);
        } catch {
          await execute('UPDATE hrms.s3_cleanup SET delete_after = $1 WHERE object_key = $2', [later(5 * 60000), key], connection);
          return false;
        }
      }
      await execute('DELETE FROM hrms.s3_cleanup WHERE object_key = $1', [key], connection);
      return true;
    });
    if (!worked) break;
  }
}

export function startObjectCleanup() {
  if (!storageConfigured()) return () => {};
  let active;
  const timer = setInterval(() => {
    active ??= drainObjectCleanup().catch(() => console.warn('Could not process S3 cleanup records.')).finally(() => { active = null; });
  }, 30000);
  timer.unref();
  return async () => { clearInterval(timer); await active; };
}
