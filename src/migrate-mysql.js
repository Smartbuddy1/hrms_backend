import { readFile, readdir } from 'node:fs/promises';
import { mysqlPool } from './config/mysql.js';

const pool = mysqlPool();
let client;
try {
  client = await pool.getConnection();
  const [[lock]] = await client.execute("SELECT GET_LOCK(CONCAT(DATABASE(), ':migrations'), 30) AS acquired");
  if (!lock.acquired) throw new Error('Could not acquire the migration lock.');
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name VARCHAR(150) PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB`);
  const [history] = await client.execute('SELECT name FROM schema_migrations');
  const applied = new Set(history.map(row => row.name));
  const folder = new URL('../migrations/', import.meta.url);
  for (const name of (await readdir(folder)).filter(name => name.endsWith('.sql')).sort()) {
    if (applied.has(name)) continue;
    const sql = await readFile(new URL(name, folder), 'utf8');
    for (const statement of sql.split(';').map(part => part.trim()).filter(Boolean)) {
      await client.query(statement.replace(/^CREATE TABLE (?!IF NOT EXISTS)/i, 'CREATE TABLE IF NOT EXISTS '));
    }
    await client.execute('INSERT INTO schema_migrations (name) VALUES (?)', [name]);
    console.log('Applied ' + name);
  }
  console.log('MySQL migrations are current.');
} catch (error) {
  console.error('MySQL migration failed: ' + (error.code ?? error.message));
  process.exitCode = 1;
} finally {
  if (client) {
    await client.query("SELECT RELEASE_LOCK(CONCAT(DATABASE(), ':migrations'))").catch(() => {});
    client.release();
  }
  await pool.end();
}
