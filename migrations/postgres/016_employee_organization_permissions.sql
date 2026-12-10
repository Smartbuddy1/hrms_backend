GRANT USAGE ON SCHEMA hrms TO hrms_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON hrms.departments, hrms.designations TO hrms_app;
GRANT USAGE, SELECT ON SEQUENCE hrms.departments_id_seq, hrms.designations_id_seq TO hrms_app;
