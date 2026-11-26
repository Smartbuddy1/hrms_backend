import mysql from 'mysql2/promise';

const defaults = { host: '127.0.0.1', port: 3306, database: 'aarya_hrms', user: 'aarya_hrms', password: '' };

export function mysqlPool({ source = false } = {}) {
  let options;
  if (source && process.env.SOURCE_MYSQL_URL) {
    try {
      const url = new URL(process.env.SOURCE_MYSQL_URL);
      if (url.protocol !== 'mysql:' || !url.hostname || !url.username || !url.pathname.slice(1)) throw new Error();
      options = {
        host: url.hostname.replace(/^\[|\]$/g, ''),
        port: Number(url.port || 3306),
        database: decodeURIComponent(url.pathname.slice(1)),
        user: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
      };
    } catch {
      throw new Error('SOURCE_MYSQL_URL must contain a MySQL connection URL.');
    }
    if (!['127.0.0.1', 'localhost', '::1'].includes(options.host)) {
      options.ssl = { rejectUnauthorized: true, verifyIdentity: true };
    }
  } else if (source) {
    throw new Error('Set SOURCE_MYSQL_URL to the source database connection.');
  } else {
    options = {
      host: process.env.DB_HOST || defaults.host,
      port: Number(process.env.DB_PORT || defaults.port),
      database: process.env.DB_NAME || defaults.database,
      user: process.env.DB_USER || defaults.user,
      password: process.env.DB_PASSWORD ?? defaults.password,
    };
  }
  const pool = mysql.createPool({
    ...options,
    dateStrings: true,
    charset: 'utf8mb4',
    timezone: 'Z',
    connectTimeout: 8000,
    connectionLimit: source ? 1 : 10,
  });
  pool.on('connection', connection => connection.query("SET time_zone = '+00:00'"));
  return pool;
}
