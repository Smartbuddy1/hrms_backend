import { db, execute, rows } from './config/db.js';
import { storeDocument } from './services/document-storage.js';
import { readObject, storageConfigured } from './services/s3.js';
import { HttpError } from './utils/validation.js';

async function counts() {
  const [state] = await rows(`SELECT COUNT(content) AS database_files, COUNT(object_key) AS s3_files FROM hrms.private_files`);
  return { database: Number(state.database_files), s3: Number(state.s3_files) };
}

async function migrate() {
  let cursor = 0;
  let copied = 0;
  for (;;) {
    const [file] = await rows(`SELECT id, content, mime_type FROM hrms.private_files
      WHERE id > $1 AND object_key IS NULL ORDER BY id LIMIT 1`, [cursor]);
    if (!file) break;
    cursor = file.id;
    const result = await storeDocument(file, async (key, connection) => {
      const [current] = await rows(`SELECT content, mime_type FROM hrms.private_files
        WHERE id = $1 AND object_key IS NULL FOR UPDATE`, [file.id], connection);
      if (!current || current.mime_type !== file.mime_type || !current.content.equals(file.content)) return null;
      await execute('UPDATE hrms.private_files SET object_key = $1, content = NULL, preview_text = NULL WHERE id = $2', [key, file.id], connection);
      return file.id;
    }, { verify: true });
    if (result !== null) copied++;
  }
  console.log(`Copied and verified ${copied} document(s) byte-for-byte.`);
}

async function verify() {
  let cursor = 0;
  let checked = 0;
  for (;;) {
    const [file] = await rows(`SELECT id, object_key FROM hrms.private_files
      WHERE id > $1 AND object_key IS NOT NULL ORDER BY id LIMIT 1`, [cursor]);
    if (!file) break;
    if (!(await readObject(file.object_key)).length) throw new Error('S3 returned an empty document.');
    cursor = file.id;
    checked++;
  }
  console.log(`Read ${checked} private stored document(s).`);
}

try {
  const [mode = '--plan', ...extra] = process.argv.slice(2);
  if (extra.length || !['--plan', '--apply', '--verify'].includes(mode)) throw new Error('Choose --plan, --apply or --verify.');
  if (mode !== '--plan' && !storageConfigured()) throw new Error('Configure DOCUMENT_STORAGE=local or S3_BUCKET and AWS_REGION in backend/.env.');
  if (mode === '--apply') await migrate();
  if (mode === '--verify') await verify();
  const state = await counts();
  console.log(`Documents in the database: ${state.database}. Documents in private object storage: ${state.s3}.`);
  if (mode !== '--plan' && state.database) {
    console.error('Some documents still require migration. Run --apply again.');
    process.exitCode = 1;
  }
} catch (error) {
  console.error('Document migration failed: ' + (error instanceof HttpError ? error.message : error.code || error.message));
  process.exitCode = 1;
} finally {
  await db.end();
}
