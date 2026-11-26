ALTER TABLE hrms.employees ADD COLUMN casual_leave_allowance INTEGER NOT NULL DEFAULT 6
  CHECK (casual_leave_allowance BETWEEN 0 AND 366);
