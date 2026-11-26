import { postgresPool, postgresTarget } from './config/postgres.js';
import { VerificationError, verifyPrivateSchema, verifyRelationships } from './services/database-verification.js';

async function verifyAnonymousHttp(project) {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!project || !key) {
    console.log('Supabase Data API HTTP probe skipped. Check the project’s Data API settings in the dashboard.');
    return;
  }
  for (const table of ['employees', 'users', 'sessions', 'private_files', 's3_cleanup']) {
    const response = await fetch('https://' + project + '.supabase.co/rest/v1/' + table + '?select=*&limit=0', {
      headers: { apikey: key, 'Accept-Profile': 'hrms' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    await response.body?.cancel();
    if (![401, 403, 404, 406].includes(response.status)) {
      throw new VerificationError('Unexpected anonymous Data API response for ' + table + ': HTTP ' + response.status);
    }
  }
  console.log('Anonymous Supabase Data API access was denied for the checked confidential endpoints.');
}

let runtime;
let owner;
try {
  const [mode, ...extra] = process.argv.slice(2);
  if (extra.length || (mode && mode !== '--runtime')) throw new VerificationError('Use --runtime to verify the active backend configuration.');
  if (mode === '--runtime' && process.env.DB_ENGINE !== 'postgres') {
    throw new VerificationError('The backend is not configured to use PostgreSQL.');
  }
  const target = postgresTarget();
  const management = postgresTarget({ migration: true });
  if (target.url.pathname !== management.url.pathname || target.project !== management.project ||
    (!target.project && (target.url.hostname !== management.url.hostname || target.url.port !== management.url.port))) {
    throw new VerificationError('Runtime and migration settings point to different databases.');
  }
  runtime = mode === '--runtime' ? (await import('./config/db.js')).db : postgresPool({ apiFormat: true });
  owner = postgresPool({ migration: true });
  const client = await runtime.connect();
  try {
    const { rows: [state] } = await client.query('SELECT version() AS version, current_user AS role, pg_is_in_recovery() AS replica');
    if (!state.version.startsWith('PostgreSQL ') || state.replica || !client.connection.stream.authorized) {
      throw new VerificationError('Expected a writable PostgreSQL server with verified TLS.');
    }
    if (target.project && state.role !== 'hrms_app') throw new VerificationError('The runtime must connect as hrms_app.');
    await client.query('SELECT 1 FROM hrms.employees LIMIT 1');
    console.log((mode === '--runtime' ? 'Backend runtime: ' : 'PostgreSQL target: ') + state.version);
    if (target.project) console.log('Supabase project reference verified: ' + target.project);
  } finally {
    client.release();
  }
  await verifyPrivateSchema(owner);
  await verifyRelationships(owner);
  console.log('Private schema, RLS, Data API role grants and foreign-key relationships verified.');
  await verifyAnonymousHttp(target.project);
} catch (error) {
  console.error('Database verification failed: ' + (error.code || error.message));
  process.exitCode = 1;
} finally {
  await runtime?.end();
  await owner?.end();
}
