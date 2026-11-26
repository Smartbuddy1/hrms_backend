import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { postgresPool } from './config/postgres.js';

const folder = new URL('../migrations/postgres/', import.meta.url);
let pool;
try {
  pool = postgresPool({ migration: true });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '30s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('aarya-hrms-schema'))");
    await client.query('CREATE SCHEMA IF NOT EXISTS hrms');
    const { rows: [state] } = await client.query(`SELECT to_regclass('hrms.schema_migrations') IS NOT NULL AS managed,
      EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'hrms') AS populated`);
    if (!state.managed && state.populated) throw new Error('The hrms schema already contains unmanaged tables. Review the destination before migrating.');
    await client.query(`CREATE TABLE IF NOT EXISTS hrms.schema_migrations (
      name VARCHAR(150) PRIMARY KEY, sha256 VARCHAR(64) NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    const { rows } = await client.query('SELECT name, sha256 FROM hrms.schema_migrations');
    const applied = new Map(rows.map(row => [row.name, row.sha256]));
    const names = (await readdir(folder)).filter(name => name.endsWith('.sql')).sort();
    if ([...applied.keys()].some(name => !names.includes(name))) throw new Error('The destination has an unknown PostgreSQL migration. Check the repository version.');
    const migrated = [];
    for (const name of names) {
      const sql = (await readFile(new URL(name, folder), 'utf8')).replace(/\r\n/g, '\n');
      const digest = createHash('sha256').update(sql).digest('hex');
      if (applied.get(name) === digest) continue;
      if (applied.has(name)) throw new Error('Previously applied PostgreSQL migration changed: ' + name);
      await client.query(sql);
      await client.query('INSERT INTO hrms.schema_migrations (name, sha256) VALUES ($1, $2)', [name, digest]);
      migrated.push(name);
    }
    await client.query('COMMIT');
    for (const name of migrated) console.log('Applied ' + name);
    console.log('PostgreSQL migrations are current.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
} catch (error) {
  console.error('PostgreSQL migration failed: ' + (error.code ?? error.message));
  process.exitCode = 1;
} finally {
  await pool?.end();
}
