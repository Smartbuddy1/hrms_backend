ALTER TABLE hrms.resume_position_criteria ADD COLUMN deleted_at TIMESTAMPTZ;
-- Register existing titles once. Subsequent additions and deletions are managed by HR.
INSERT INTO hrms.resume_position_criteria (id,designation)
SELECT gen_random_uuid(), designation FROM (
  SELECT DISTINCT trim(designation) COLLATE "default" AS designation FROM hrms.employees
  UNION SELECT DISTINCT trim(designation) COLLATE "default" FROM hrms.candidates
) titles WHERE designation <> '' ON CONFLICT (designation) DO NOTHING;
