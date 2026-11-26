import { mysqlPool } from './mysql.js';
import { postgresPool } from './postgres.js';

const engine = process.env.DB_ENGINE || 'mysql';
if (!['mysql', 'postgres'].includes(engine)) throw new Error('DB_ENGINE must be mysql or postgres.');
const postgres = engine === 'postgres';
export const db = postgres ? postgresPool({ apiFormat: true }) : mysqlPool();

export async function transaction(work, { snapshot = false } = {}) {
  const connection = await (postgres ? db.connect() : db.getConnection());
  try {
    await connection.query(postgres && snapshot ? 'BEGIN ISOLATION LEVEL REPEATABLE READ' : 'BEGIN');
    const result = await work(connection);
    await connection.query('COMMIT');
    return result;
  } catch (error) {
    await connection.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

export const placeholders = (length, offset = 0) => Array.from({ length }, (_, index) => '$' + (index + offset + 1));

async function query(sql, params, executor = db) {
  if (postgres) return executor.query(sql, params);
  // The rollback adapter rewrites only the application's static SQL. User values stay bound.
  const bindings = [];
  const legacySql = sql.replace(/\bhrms\./g, '').replace(/\$(\d+)/g, (_, number) => {
    bindings.push(params[Number(number) - 1]);
    return '?';
  });
  const [result] = await executor.execute(legacySql, bindings);
  return Array.isArray(result) ? { rows: result } : { rowCount: result.affectedRows, insertId: result.insertId };
}

export async function rows(sql, params = [], executor) {
  return (await query(sql, params, executor)).rows;
}

export async function execute(sql, params = [], executor) {
  return (await query(sql, params, executor)).rowCount;
}

export async function insertId(sql, params, executor) {
  const result = await query(postgres ? sql + ' RETURNING id' : sql, params, executor);
  return postgres ? result.rows[0].id : result.insertId;
}

export function saveInterviewFeedback(columns, params) {
  const changes = columns.slice(1);
  const conflict = postgres
    ? 'ON CONFLICT (candidate_id) DO UPDATE SET ' + changes.map(column => column + ' = EXCLUDED.' + column).join(', ')
    : 'AS updated ON DUPLICATE KEY UPDATE ' + changes.map(column => column + ' = updated.' + column).join(', ');
  return execute('INSERT INTO hrms.interview_feedback (' + columns.join(', ') + ') VALUES (' +
    placeholders(columns.length).join(', ') + ') ' + conflict, params);
}
