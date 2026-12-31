ALTER TABLE hrms.medical_leave_requests
  DROP CONSTRAINT medical_leave_requests_category_check,
  ADD CONSTRAINT medical_leave_requests_category_check
    CHECK (category IN ('Medical urgency', 'Other'));
