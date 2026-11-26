import { readFileSync } from 'node:fs';
import tls from 'node:tls';
import pg from 'pg';

const { Pool, types } = pg;

function safeInteger(value) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error('PostgreSQL integer exceeds the safe JavaScript range.');
  return parsed;
}

export const postgresTypes = (apiFormat = false) => ({
  getTypeParser(oid, format) {
    if (format && format !== 'text') return types.getTypeParser(oid, format);
    if (oid === 20) return safeInteger;
    if (oid === 1082) return value => value;
    if (oid === 16 && apiFormat) return value => value === 't' ? 1 : 0;
    if (oid === 1184 && apiFormat) {
      const parse = types.getTypeParser(oid);
      return value => parse(value).toISOString().slice(0, 19).replace('T', ' ');
    }
    return types.getTypeParser(oid, format);
  },
});

export function postgresTarget({ migration = false } = {}) {
  const variable = migration && process.env.DATABASE_MIGRATION_URL ? 'DATABASE_MIGRATION_URL' : 'DATABASE_URL';
  let url;
  let username;
  let password;
  let database;
  try {
    url = new URL(process.env[variable] ?? '');
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || !url.pathname.slice(1)) throw new Error();
    username = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
    database = decodeURIComponent(url.pathname.slice(1));
  } catch {
    throw new Error(variable + ' must contain a PostgreSQL connection URL.');
  }
  const direct = /^db\.([a-z0-9]+)\.supabase\.co$/i.exec(url.hostname);
  const pooler = url.hostname.endsWith('.pooler.supabase.com');
  const isSupabase = Boolean(direct || pooler);
  const pooledName = pooler ? /^([^.]+)\.([a-z0-9]+)$/.exec(username) : null;
  const project = direct?.[1] ?? pooledName?.[2] ?? null;
  const expected = process.env.SUPABASE_PROJECT_REF?.trim();
  if ((isSupabase && (!expected || project !== expected)) || (expected && !isSupabase)) {
    throw new Error(variable + ' does not match SUPABASE_PROJECT_REF.');
  }
  if (isSupabase && url.port && url.port !== '5432') {
    throw new Error(variable + ' must use the Supabase direct or session connection on port 5432.');
  }
  if (isSupabase && migration && variable !== 'DATABASE_MIGRATION_URL') {
    throw new Error('Set DATABASE_MIGRATION_URL to the Supabase migration owner connection.');
  }
  if (isSupabase && !migration && (pooler ? pooledName?.[1] : username) !== 'hrms_app') {
    throw new Error('DATABASE_URL must use the restricted hrms_app role.');
  }
  let ca;
  if (process.env.DATABASE_SSL_CA_FILE) {
    try {
      ca = readFileSync(process.env.DATABASE_SSL_CA_FILE, 'utf8');
    } catch {
      throw new Error('Could not read DATABASE_SSL_CA_FILE.');
    }
  }
  // Configure TLS explicitly. URL parameters must not override the verification settings.
  const trustedRoots = ca && [...(tls.getCACertificates?.('default') ?? tls.rootCertificates), ca];
  return { url, username, password, database, project, ssl: { rejectUnauthorized: true, ...(trustedRoots ? { ca: trustedRoots } : {}) } };
}

export function postgresPool({ migration = false, apiFormat = false } = {}) {
  const { url, username, password, database, ssl } = postgresTarget({ migration });
  const pool = new Pool({
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: Number(url.port || 5432),
    database,
    user: username,
    password,
    ssl,
    types: postgresTypes(apiFormat),
    max: migration ? 1 : 5,
    connectionTimeoutMillis: 8000,
  });
  pool.on('error', error => console.error('PostgreSQL connection error (' + (error.code || error.name) + ').'));
  return pool;
}
