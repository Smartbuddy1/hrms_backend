import assert from 'node:assert/strict';
import { test } from 'node:test';
import { postgresTarget, postgresTypes } from '../src/config/postgres.js';

test('PostgreSQL results preserve the existing API number, boolean and calendar date formats', () => {
  const types = postgresTypes(true);
  assert.equal(types.getTypeParser(20)('4294967295'), 4294967295);
  assert.throws(() => types.getTypeParser(20)('9007199254740992'), /safe JavaScript range/);
  assert.equal(types.getTypeParser(1082)('2026-11-30'), '2026-11-30');
  assert.equal(types.getTypeParser(16)('t'), 1);
  assert.equal(types.getTypeParser(16)('f'), 0);
  assert.equal(types.getTypeParser(1184)('2026-12-01 00:15:00+05:30'), '2026-11-30 18:45:00');
  assert.equal(postgresTypes().getTypeParser(16)('t'), true);
});

test('Supabase URLs must match the project, role and session or direct port and cannot disable TLS verification', () => {
  const keys = ['SUPABASE_PROJECT_REF', 'DATABASE_URL', 'DATABASE_MIGRATION_URL', 'DATABASE_SSL_CA_FILE'];
  const previous = new Map(keys.map(key => [key, process.env[key]]));
  try {
    process.env.SUPABASE_PROJECT_REF = 'testproject';
    process.env.DATABASE_SSL_CA_FILE = '';
    process.env.DATABASE_URL = 'postgresql://hrms_app.testproject@aws-0-test.pooler.supabase.com:5432/postgres?sslmode=disable';
    process.env.DATABASE_MIGRATION_URL = 'postgresql://postgres@db.testproject.supabase.co:5432/postgres';
    assert.equal(postgresTarget().ssl.rejectUnauthorized, true);
    assert.equal(postgresTarget({ migration: true }).project, 'testproject');
    process.env.DATABASE_URL = process.env.DATABASE_URL.replace(':5432', ':6543');
    assert.throws(() => postgresTarget(), /port 5432/);
    process.env.DATABASE_URL = 'postgresql://hrms_app.other.testproject@aws-0-test.pooler.supabase.com:5432/postgres';
    assert.throws(() => postgresTarget(), /SUPABASE_PROJECT_REF/);
    process.env.DATABASE_URL = process.env.DATABASE_MIGRATION_URL;
    assert.throws(() => postgresTarget(), /restricted hrms_app/);
    process.env.SUPABASE_PROJECT_REF = 'otherproject';
    assert.throws(() => postgresTarget({ migration: true }), /SUPABASE_PROJECT_REF/);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
