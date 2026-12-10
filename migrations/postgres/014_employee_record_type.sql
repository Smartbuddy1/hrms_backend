ALTER TABLE hrms.employees
  ADD COLUMN record_type TEXT NOT NULL DEFAULT 'Employee'
    CHECK (record_type IN ('Employee', 'Worker', 'Intern')),
  ALTER COLUMN employee_number DROP NOT NULL,
  ALTER COLUMN full_name DROP NOT NULL,
  ALTER COLUMN designation DROP NOT NULL,
  ALTER COLUMN department DROP NOT NULL,
  ALTER COLUMN joining_date DROP NOT NULL,
  ALTER COLUMN mobile DROP NOT NULL,
  ADD CHECK (record_type = 'Worker' OR
    (employee_number IS NOT NULL AND full_name IS NOT NULL AND designation IS NOT NULL
      AND department IS NOT NULL AND joining_date IS NOT NULL AND mobile IS NOT NULL));
