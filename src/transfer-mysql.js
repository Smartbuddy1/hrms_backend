import { createHash, randomBytes } from 'node:crypto';
import { mysqlPool } from './config/mysql.js';
import { postgresPool } from './config/postgres.js';
import { VerificationError, verifyPrivateSchema, verifyRelationships } from './services/database-verification.js';

const tables = [
  { name: 'employees', columns: `id employee_number full_name designation department joining_date mobile emergency_contact email
    current_address permanent_address father_name mother_name marital_status spouse_name aadhaar_encrypted declaration signature_date
    previous_employment pf_applicable esic_applicable created_at`, booleans: ['declaration', 'previous_employment', 'pf_applicable', 'esic_applicable'] },
  { name: 'users', columns: 'id employee_id mobile name role password_hash' },
  { name: 'sessions', key: 'token_hash', columns: 'token_hash user_id expires_at' },
  { name: 'candidates', columns: 'id full_name mobile email designation department interview_date created_at' },
  { name: 'interview_feedback', key: 'candidate_id',
    columns: 'candidate_id interview_date interviewer technical communication experience overall_feedback remarks result rejection_reason other_explanation' },
  { name: 'private_files', blob: true,
    columns: 'id employee_id candidate_id kind slot file_name mime_type content preview_text uploaded_at uploaded_by' },
  { name: 'leave_records', columns: 'id employee_id leave_type application_date from_date to_date reason approved_management approved_hr updated_at',
    booleans: ['approved_management', 'approved_hr'] },
  { name: 'od_records', columns: 'id employee_id site from_date to_date approved_management updated_at', booleans: ['approved_management'] },
  { name: 'schema_migrations', dest: 'mysql_schema_migrations', key: 'name', columns: 'name applied_at' },
].map(item => ({
  ...item, dest: item.dest || item.name, key: item.key || 'id',
  columns: item.columns.trim().split(/\s+/), booleans: item.booleans || [],
}));
const timestamp = /^(?:created|updated|uploaded|applied|expires)_at$/;
const maxId = 4294967295;
const stop = message => { throw new VerificationError(message); };

async function sourceInventory(client) {
  const [columns] = await client.query(`SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()`);
  const columnMap = Map.groupBy(columns, row => row.table_name);
  if (!tables.some(table => columnMap.has(table.name))) {
    console.log('Source schema contains no HRMS tables or migration ledger.');
    return null;
  }
  const [metadata] = await client.query(`SELECT TABLE_NAME AS table_name, ENGINE AS engine, AUTO_INCREMENT AS next_id
    FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()`);
  const byTable = new Map(metadata.map(row => [row.table_name, row]));
  const counts = new Map();
  for (const table of tables) {
    const actual = columnMap.get(table.name)?.map(row => row.column_name);
    if (!actual || actual.length !== table.columns.length || table.columns.some(column => !actual.includes(column)) ||
      byTable.get(table.name)?.engine !== 'InnoDB') stop('Unexpected MySQL table structure: ' + table.name);
    const [[{ count }]] = await client.query('SELECT COUNT(*) AS count FROM ' + table.name);
    counts.set(table.name, Number(count));
  }
  const [history] = await client.query('SELECT name FROM schema_migrations ORDER BY name');
  const applied = new Set(history.map(row => row.name));
  if (!['001_hrms.sql', '002_password_hash_capacity.sql'].every(name => applied.has(name))) {
    stop('Expected MySQL migrations are missing. Review the source migration history first.');
  }
  console.log('MySQL migrations recorded: ' + applied.size + ' (both repository migrations present).');
  console.table(tables.map(table => ({ table: table.name, source: counts.get(table.name) })));
  return { counts, byTable };
}

function sourceValue(table, column, value) {
  if (value == null) return null;
  if (table.booleans.includes(column)) {
    if (value !== 0 && value !== 1) stop('Invalid MySQL boolean in ' + table.name + '.' + column);
    return value === 1;
  }
  if (timestamp.test(column)) {
    const date = new Date(value.replace(' ', 'T') + 'Z');
    if (Number.isNaN(date.getTime())) stop('Invalid MySQL timestamp in ' + table.name + '.' + column);
    return date;
  }
  return value;
}

function keyOf(value) {
  return Buffer.isBuffer(value) ? value.toString('hex') : value;
}

function equal(left, right) {
  if (left instanceof Date) return right instanceof Date && left.getTime() === right.getTime();
  if (Buffer.isBuffer(left)) return Buffer.isBuffer(right) && left.equals(right);
  return left === right;
}

async function scan(source, destination, table, mode, expected) {
  const size = table.blob ? 1 : 100;
  const destColumns = table.columns.map(column =>
    column === 'content' ? "encode(sha256(content), 'hex') AS content" : column).join(', ');
  let cursor = null;
  let matched = 0;
  let seen = 0;
  let max = 0;
  while (true) {
    const where = cursor === null ? '' : ' WHERE ' + table.key + ' > ?';
    const [batch] = await source.execute(`SELECT ${table.columns.join(', ')} FROM ${table.name}${where}
      ORDER BY ${table.key} LIMIT ${size}`, cursor === null ? [] : [cursor]);
    if (!batch.length) break;
    const keys = batch.map(row => row[table.key]);
    const { rows } = await destination.query(`SELECT ${destColumns} FROM hrms.${table.dest} WHERE ${table.key} = ANY($1)`, [keys]);
    const current = new Map(rows.map(row => [keyOf(row[table.key]), row]));
    const missing = [];
    for (const row of batch) {
      const previous = current.get(keyOf(row[table.key]));
      const values = table.columns.map(column => sourceValue(table, column, row[column]));
      if (previous) {
        const identical = table.columns.every((column, index) => column === 'content'
          ? createHash('sha256').update(values[index]).digest('hex') === previous[column]
          : equal(values[index], previous[column]));
        if (!identical) stop('Destination conflict in ' + table.dest + '. Review the differing records before proceeding.');
        matched++;
      } else {
        if (mode === 'verify') stop('A MySQL row is missing from PostgreSQL in ' + table.dest + '.');
        if (mode === 'copy') missing.push(values);
      }
    }
    if (missing.length) {
      const valueSets = missing.map((row, index) =>
        '(' + row.map((_, column) => '$' + (index * row.length + column + 1)).join(', ') + ')');
      await destination.query(`INSERT INTO hrms.${table.dest} (${table.columns.join(', ')}) VALUES ${valueSets.join(', ')}`, missing.flat());
      matched += missing.length;
    }
    seen += batch.length;
    cursor = keys.at(-1);
    if (table.key === 'id') max = cursor;
  }
  const { rows: [{ count }] } = await destination.query('SELECT COUNT(*) FROM hrms.' + table.dest);
  if (seen !== expected) stop('Source row count changed during the snapshot: ' + table.name);
  if (count !== matched) stop('Destination has rows absent from MySQL in ' + table.dest + '. Review them before proceeding.');
  return { table: table.name, source: seen, destination: count, max };
}

async function nextId(client, table) {
  const { rows: [state] } = await client.query('SELECT last_value, is_called FROM hrms.' + table.name + '_id_seq');
  return state.last_value + Number(state.is_called);
}

async function checkSequences(client, stats, inventory, apply) {
  const sequences = [];
  for (const table of tables.filter(table => table.key === 'id')) {
    const max = stats.find(entry => entry.table === table.name).max;
    const current = await nextId(client, table);
    const sourceNext = Number(inventory.byTable.get(table.name).next_id ?? 1);
    const expected = Math.max(max + 1, sourceNext);
    if (!Number.isSafeInteger(expected) || expected > maxId || current > maxId) {
      stop('No valid next ID is available in ' + table.name + '.');
    }
    if (!apply && current < expected) stop('The next PostgreSQL ID is below the MySQL range in ' + table.name + '.');
    const next = Math.max(current, expected);
    if (apply && current !== next) await client.query('ALTER SEQUENCE hrms.' + table.name + '_id_seq RESTART WITH ' + next);
    sequences.push({ name: table.name, next });
  }
  if (!apply) return;
  const candidate = sequences.find(table => table.name === 'candidates');
  await client.query('SAVEPOINT insertion_probe');
  const { rows: [{ id }] } = await client.query(`INSERT INTO hrms.candidates
    (full_name, mobile, email, designation, department, interview_date) VALUES
    ('Migration probe', '0000000000', $1, 'Verification', 'Verification', CURRENT_DATE) RETURNING id`,
  [randomBytes(8).toString('hex') + '@example.invalid']);
  if (id !== candidate.next) stop('PostgreSQL generated an unexpected ID.');
  await client.query('ROLLBACK TO SAVEPOINT insertion_probe');
  await client.query('ALTER SEQUENCE hrms.candidates_id_seq RESTART WITH ' + candidate.next);
}

async function transfer(source, destination, inventory, mode) {
  const apply = mode === '--apply';
  await destination.query(apply ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    if (apply) {
      await destination.query("SET LOCAL lock_timeout = '30s'");
      await destination.query("SELECT pg_advisory_xact_lock(hashtext('aarya-hrms-schema'))");
      await destination.query('LOCK TABLE ' + tables.map(table => 'hrms.' + table.dest).join(', ') + ' IN SHARE ROW EXCLUSIVE MODE');
    }
    await verifyPrivateSchema(destination);
    const run = async phase => {
      const stats = [];
      for (const table of tables) stats.push(await scan(source, destination, table, phase, inventory.counts.get(table.name)));
      return stats;
    };
    let stats = await run(mode === '--verify' ? 'verify' : 'plan');
    if (apply) {
      await run('copy');
      stats = await run('verify');
    }
    await verifyRelationships(destination);
    if (mode !== '--plan') await checkSequences(destination, stats, inventory, apply);
    await destination.query('COMMIT');
    console.table(stats.map(({ max: _max, ...counts }) => counts));
    console.log(apply ? 'Transfer committed. Row values, file checksums, foreign keys and generated IDs verified.' :
      mode === '--verify' ? 'Transfer verified. Row values, file checksums, foreign keys and next IDs matched.' :
        'Transfer plan found no conflicts. No records were written.');
  } catch (error) {
    await destination.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

let sourcePool;
let targetPool;
let source;
let destination;
try {
  const args = process.argv.slice(2);
  const mode = args[0] || '--plan';
  if (args.length > 1 || !['--plan', '--apply', '--verify', '--source-only'].includes(mode)) {
    stop('Choose --source-only, --plan, --apply or --verify.');
  }
  sourcePool = mysqlPool({ source: true });
  source = await sourcePool.getConnection();
  await source.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  await source.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
  const inventory = await sourceInventory(source);
  if (mode !== '--source-only') {
    if (!inventory) stop('Review SOURCE_MYSQL_URL before transferring. For a confirmed fresh install use the PostgreSQL schema migrations.');
    targetPool = postgresPool({ migration: true });
    destination = await targetPool.connect();
    await transfer(source, destination, inventory, mode);
  }
} catch (error) {
  console.error('MySQL transfer failed: ' + (error instanceof VerificationError ? error.message : error.code || error.message));
  process.exitCode = 1;
} finally {
  if (source) {
    await source.query('ROLLBACK').catch(() => {});
    source.release();
  }
  destination?.release();
  await sourcePool?.end();
  await targetPool?.end();
}
