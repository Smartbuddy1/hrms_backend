import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { postgresTarget } from './config/postgres.js';

const { LOCAL_POSTGRES_PG_CTL: executable, LOCAL_POSTGRES_DATA_DIR: cluster } = process.env;

function startLocalPostgres() {
  if (!executable && !cluster) return;
  if (!executable || !cluster) throw new Error('Set both LOCAL_POSTGRES_PG_CTL and LOCAL_POSTGRES_DATA_DIR in backend/.env.');
  if (process.env.DB_ENGINE !== 'postgres' || !['localhost', '127.0.0.1', '[::1]'].includes(postgresTarget().url.hostname)) {
    throw new Error('Local PostgreSQL startup requires a loopback PostgreSQL connection in backend/.env.');
  }

  const pgCtl = resolve(executable);
  const dataDirectory = resolve(cluster);
  if (!existsSync(pgCtl) || !existsSync(join(dataDirectory, 'PG_VERSION'))) {
    throw new Error('Check the pg_ctl executable and existing PostgreSQL data directory in backend/.env.');
  }
  const status = spawnSync(pgCtl, ['status', '-D', dataDirectory], { stdio: 'ignore', windowsHide: true });
  if (status.status === 0) return;
  if (status.status !== 3) throw new Error('Could not check the status of the existing PostgreSQL cluster.');

  const log = join(dirname(dataDirectory), 'postgres-startup.log');
  // pg_ctl restart reuses the saved port and TLS options from this stopped cluster.
  const command = existsSync(join(dataDirectory, 'postmaster.opts')) ? 'restart' : 'start';
  const result = spawnSync(pgCtl, [command, '-D', dataDirectory, '-l', log, '-w', '-t', '60'], { stdio: 'inherit', windowsHide: true });
  if (result.status !== 0) throw new Error(`Could not start PostgreSQL. Check ${log}`);
}

try {
  startLocalPostgres();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
