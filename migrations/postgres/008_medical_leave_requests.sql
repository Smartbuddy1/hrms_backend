CREATE TABLE hrms.medical_leave_requests (
  id UUID PRIMARY KEY,
  employee_id BIGINT NOT NULL REFERENCES hrms.employees(id) ON DELETE CASCADE,
  from_date DATE NOT NULL,
  to_date DATE NOT NULL CHECK (to_date >= from_date),
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  remarks TEXT,
  category TEXT NOT NULL DEFAULT 'Medical urgency' CHECK (category='Medical urgency'),
  report_file_id BIGINT REFERENCES hrms.private_files(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Pending','Approved','Rejected')),
  leave_record_id BIGINT UNIQUE REFERENCES hrms.leave_records(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  submitted_at TIMESTAMPTZ,
  reviewed_at TIMESTAMPTZ,
  reviewed_by BIGINT REFERENCES hrms.users(id) ON DELETE SET NULL,
  CHECK (to_date-from_date < 366)
);
CREATE INDEX ON hrms.medical_leave_requests (employee_id,created_at DESC);
CREATE TABLE hrms.medical_leave_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id UUID NOT NULL REFERENCES hrms.medical_leave_requests(id) ON DELETE CASCADE,
  actor_id BIGINT REFERENCES hrms.users(id) ON DELETE SET NULL,
  event TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE hrms.medical_leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE hrms.medical_leave_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hrms.medical_leave_requests,hrms.medical_leave_events FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON hrms.medical_leave_requests,hrms.medical_leave_events TO hrms_app;
GRANT USAGE,SELECT ON SEQUENCE hrms.medical_leave_events_id_seq TO hrms_app;
CREATE POLICY backend_only ON hrms.medical_leave_requests TO hrms_app USING (true) WITH CHECK (true);
CREATE POLICY backend_only ON hrms.medical_leave_events TO hrms_app USING (true) WITH CHECK (true);
