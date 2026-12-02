import { createHash } from 'node:crypto';
import { db, rows, execute } from './config/db.js';
import { storeDocument } from './services/document-storage.js';
import { getResume } from './services/resume-storage.js';
import { localStorage, readObject, s3Configured } from './services/s3.js';

// Only these fixed identifiers are interpolated into SQL.
const sources = [
  { table: 'private_files', key: 'object_key', mime: 'mime_type', inline: true },
  { table: 'medical_leave_requests', key: 'report_object_key', mime: 'report_mime' },
  { table: 'resume_matching_results', key: 'resume_storage_path', mime: 'resume_mime', resume: true },
];

async function processSource({table, key, mime, inline, resume}, mode) {
  const records = await rows(`SELECT id, ${key} AS path, ${mime} AS mime
    FROM hrms.${table} WHERE ${resume ? 'storage_ready' : inline ? 'TRUE' : key + ' IS NOT NULL'} ORDER BY id`);
  let pending = 0;
  let verified = 0;
  for (const record of records) {
    const legacy = !record.path || record.path.startsWith('local/') || record.path.startsWith('matching/');
    if (!legacy) {
      if (mode === '--verify') {
        const content = await readObject(record.path);
        if (!content.length) throw new Error('Empty S3 object');
        verified++;
      }
      continue;
    }
    pending++;
    if (mode !== '--apply') continue;
    const content = record.path ? await (resume ? getResume(record.path) : readObject(record.path))
      : (await rows('SELECT content FROM hrms.private_files WHERE id=$1', [record.id]))[0]?.content;
    if (!content?.length) throw new Error('Source file unavailable');
    const copied = await storeDocument({content, mime_type: record.mime}, async (destination, connection) => {
      const conditions = ['id=$2', key + ' IS NOT DISTINCT FROM $3'];
      const params = [destination, record.id, record.path];
      if (inline && !record.path) { conditions.push('content=$4'); params.push(content); }
      if (resume) { conditions.push('resume_sha256=$4'); params.push(createHash('sha256').update(content).digest('hex')); }
      const updated = await execute(`UPDATE hrms.${table} SET ${key}=$1${inline ? ', content=NULL' : ''}
        WHERE ${conditions.join(' AND ')}`, params, connection);
      return updated ? record.id : null;
    }, {verify:true});
    if (copied !== null) { verified++; pending--; }
  }
  console.log(`${table}: ${records.length} records, ${pending} awaiting transfer, ${verified} verified.`);
  if (pending && mode !== '--plan') process.exitCode = 1;
}

try {
  const mode = process.argv[2] || '--plan';
  if (!['--plan','--apply','--verify'].includes(mode)) throw new Error('Unknown migration mode');
  if (mode !== '--plan' && (localStorage() || !s3Configured())) throw new Error('Select S3 storage before transfer');
  for (const source of sources) await processSource(source, mode);
} catch (error) {
  console.error('S3 transfer stopped:', error.code || error.name, error.status ? error.message : '');
  process.exitCode = 1;
} finally { await db.end(); }
