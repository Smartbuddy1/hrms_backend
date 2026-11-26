ALTER TABLE hrms.resignations
  ADD COLUMN handover_to_id BIGINT REFERENCES hrms.employees(id) ON DELETE SET NULL,
  ADD COLUMN handover_to_name VARCHAR(160),
  ADD CONSTRAINT resignation_handover_other_employee CHECK (handover_to_id <> employee_id);
CREATE INDEX ON hrms.resignations (handover_to_id);
