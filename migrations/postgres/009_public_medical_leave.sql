ALTER TABLE hrms.medical_leave_requests
  ADD COLUMN report_object_key TEXT UNIQUE,
  ADD COLUMN report_name VARCHAR(255),
  ADD COLUMN report_mime VARCHAR(100),
  ADD COLUMN submission_hash CHAR(64),
  ADD COLUMN identity_verified BOOLEAN NOT NULL DEFAULT TRUE;
-- Medical request files use the same private storage and durable deletion queue.
CREATE FUNCTION hrms.cleanup_medical_report() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF OLD.report_object_key IS NOT NULL THEN
    INSERT INTO hrms.s3_cleanup (object_key,delete_after)
    VALUES (OLD.report_object_key,CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER medical_report_cleanup AFTER DELETE ON hrms.medical_leave_requests
FOR EACH ROW EXECUTE FUNCTION hrms.cleanup_medical_report();
