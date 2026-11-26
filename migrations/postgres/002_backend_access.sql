REVOKE ALL ON SCHEMA hrms FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA hrms FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA hrms FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA hrms FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA hrms REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA hrms REVOKE ALL ON SEQUENCES FROM PUBLIC;

DO $$
DECLARE
  api_role text;
  table_name text;
BEGIN
  FOR api_role IN
    SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'authenticator', 'service_role')
  LOOP
    EXECUTE format('REVOKE ALL ON SCHEMA hrms FROM %I', api_role);
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA hrms FROM %I', api_role);
    EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA hrms FROM %I', api_role);
    EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA hrms FROM %I', api_role);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA hrms REVOKE ALL ON TABLES FROM %I', api_role);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA hrms REVOKE ALL ON SEQUENCES FROM %I', api_role);
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    CREATE ROLE hrms_app NOLOGIN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app'
    AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
  ) THEN
    RAISE EXCEPTION 'hrms_app must be a restricted backend role';
  END IF;
  GRANT USAGE ON SCHEMA hrms TO hrms_app;
  GRANT USAGE ON ALL SEQUENCES IN SCHEMA hrms TO hrms_app;
  FOR table_name IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'hrms'
  LOOP
    EXECUTE format('ALTER TABLE hrms.%I ENABLE ROW LEVEL SECURITY', table_name);
    IF table_name NOT IN ('schema_migrations', 'mysql_schema_migrations') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON hrms.%I TO hrms_app', table_name);
      EXECUTE format(
        'CREATE POLICY backend_only ON hrms.%I TO hrms_app USING (true) WITH CHECK (true)', table_name
      );
    END IF;
  END LOOP;
END;
$$;
