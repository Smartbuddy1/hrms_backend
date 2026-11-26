-- Separate criteria registry: the existing project has designation strings, not a position/JD table.
-- No example vacancies or invented job criteria are inserted by this migration.
CREATE TABLE hrms.resume_position_criteria (
  id UUID PRIMARY KEY,
  designation TEXT NOT NULL UNIQUE,
  job_description TEXT,
  required_skills JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(required_skills) = 'array'),
  experience_years NUMERIC(4,1) CHECK (experience_years BETWEEN 0 AND 60),
  education_requirements JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(education_requirements) = 'array'),
  weights JSONB NOT NULL DEFAULT '{"semantic":0.4,"skills":0.35,"experience":0.15,"education":0.1}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE hrms.resume_matching_results (
  id UUID PRIMARY KEY,
  candidate_id BIGINT REFERENCES hrms.candidates(id) ON DELETE SET NULL,
  candidate_name VARCHAR(160) NOT NULL,
  position_id UUID NOT NULL REFERENCES hrms.resume_position_criteria(id),
  criteria_snapshot JSONB NOT NULL,
  resume_storage_path TEXT NOT NULL UNIQUE,
  resume_filename VARCHAR(255) NOT NULL,
  resume_mime VARCHAR(100) NOT NULL,
  resume_sha256 CHAR(64) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  created_by BIGINT REFERENCES hrms.users(id) ON DELETE SET NULL,
  stage VARCHAR(32) NOT NULL CHECK (stage IN ('uploading','queued','extracting','identifying','comparing','calculating','completed','failed')),
  storage_ready BOOLEAN NOT NULL DEFAULT FALSE,
  processing_token UUID,
  lease_until TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  analysis JSONB,
  semantic_score NUMERIC(6,2) CHECK (semantic_score BETWEEN 0 AND 100),
  skills_score NUMERIC(6,2) CHECK (skills_score BETWEEN 0 AND 100),
  experience_score NUMERIC(6,2) CHECK (experience_score BETWEEN 0 AND 100),
  education_score NUMERIC(6,2) CHECK (education_score BETWEEN 0 AND 100),
  final_score NUMERIC(6,2) CHECK (final_score BETWEEN 0 AND 100),
  review_status VARCHAR(24) NOT NULL DEFAULT 'Not reviewed' CHECK (review_status IN ('Not reviewed','HR Review','Shortlisted','Not Selected')),
  reviewed_by BIGINT REFERENCES hrms.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((stage = 'completed') = (analysis IS NOT NULL AND final_score IS NOT NULL))
);
CREATE INDEX ON hrms.resume_matching_results (created_at DESC);
CREATE INDEX ON hrms.resume_matching_results (candidate_id);
CREATE INDEX ON hrms.resume_matching_results (stage, lease_until);
CREATE UNIQUE INDEX ON hrms.resume_matching_results (created_by, request_hash);
ALTER TABLE hrms.resume_position_criteria ENABLE ROW LEVEL SECURITY;
ALTER TABLE hrms.resume_matching_results ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hrms.resume_position_criteria, hrms.resume_matching_results FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON hrms.resume_position_criteria, hrms.resume_matching_results TO hrms_app;
CREATE POLICY backend_only ON hrms.resume_position_criteria TO hrms_app USING (true) WITH CHECK (true);
CREATE POLICY backend_only ON hrms.resume_matching_results TO hrms_app USING (true) WITH CHECK (true);
