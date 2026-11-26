ALTER TABLE hrms.private_files
  ADD COLUMN object_key VARCHAR(512) UNIQUE,
  ALTER COLUMN content DROP NOT NULL,
  ADD CONSTRAINT private_file_storage CHECK ((content IS NULL) <> (object_key IS NULL));

CREATE TABLE hrms.s3_cleanup (
  object_key VARCHAR(512) PRIMARY KEY,
  delete_after TIMESTAMPTZ NOT NULL
);
CREATE INDEX ON hrms.s3_cleanup (delete_after);
ALTER TABLE hrms.s3_cleanup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hrms.s3_cleanup FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON hrms.s3_cleanup TO hrms_app;
CREATE POLICY backend_only ON hrms.s3_cleanup TO hrms_app USING (true) WITH CHECK (true);
