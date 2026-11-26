export const applicationTables = [
  'employees', 'users', 'sessions', 'candidates', 'interview_feedback', 'private_files', 'leave_records', 'od_records',
];

export const protectedTables = [...applicationTables, 's3_cleanup', 'schema_migrations', 'mysql_schema_migrations'];

export class VerificationError extends Error {}

export async function verifyRelationships(client) {
  const relationships = [
    ['users', 'employee_id', 'employees'], ['sessions', 'user_id', 'users'],
    ['interview_feedback', 'candidate_id', 'candidates'], ['private_files', 'employee_id', 'employees'],
    ['private_files', 'candidate_id', 'candidates'], ['private_files', 'uploaded_by', 'users'],
    ['leave_records', 'employee_id', 'employees'], ['od_records', 'employee_id', 'employees'],
  ];
  for (const [child, column, parent] of relationships) {
    const { rows: [check] } = await client.query(`SELECT EXISTS (
      SELECT 1 FROM hrms.${child} c LEFT JOIN hrms.${parent} p ON p.id = c.${column}
      WHERE c.${column} IS NOT NULL AND p.id IS NULL
    ) AS orphan`);
    if (check.orphan) throw new VerificationError('Orphaned relationship: ' + child + '.' + column);
  }
}

export async function verifyPrivateSchema(client) {
  const { rows } = await client.query(`SELECT c.relname, c.relrowsecurity
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'hrms' AND c.relkind = 'r' AND c.relname = ANY($1)`, [protectedTables]);
  if (rows.length !== protectedTables.length || rows.some(row => !row.relrowsecurity)) {
    throw new VerificationError('The private schema is missing an expected table or RLS.');
  }
  const { rows: [grant] } = await client.query(`SELECT
    EXISTS (
      SELECT 1 FROM pg_namespace n, LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) a
      WHERE n.nspname = 'hrms' AND a.grantee = 0
    ) OR EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
        LATERAL aclexplode(COALESCE(c.relacl, acldefault(CASE WHEN c.relkind = 'S' THEN 's'::"char" ELSE 'r'::"char" END, c.relowner))) a
      WHERE n.nspname = 'hrms' AND c.relkind IN ('r', 'S') AND a.grantee = 0
    ) OR EXISTS (
      SELECT 1 FROM pg_roles r CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'hrms' AND c.relkind = 'r' AND r.rolname IN ('anon', 'authenticated', 'authenticator', 'service_role')
      AND (has_schema_privilege(r.oid, n.oid, 'USAGE') OR has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        OR has_any_column_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
        OR pg_has_role(r.oid, 'hrms_app', 'MEMBER'))
    ) AS exposed`);
  if (grant.exposed) throw new VerificationError('Public or Supabase Data API privileges were found in the HR schema.');
}
