ALTER TABLE hrms.employees ADD COLUMN paid_leave_allowance INTEGER NOT NULL DEFAULT 6
  CHECK (paid_leave_allowance BETWEEN 0 AND 366);
