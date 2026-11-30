-- Multiple medical submissions may refer to the same already-counted leave.
ALTER TABLE hrms.medical_leave_requests
  DROP CONSTRAINT IF EXISTS medical_leave_requests_leave_record_id_key;
