-- Run in the intended Supabase project's SQL Editor as the project owner.
-- This bucket is exclusive to the new module. Do not change existing bucket policies.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'candidate-resumes' AND public) THEN
    RAISE EXCEPTION 'candidate-resumes is public. Review the existing bucket before proceeding.';
  END IF;
END $$;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('candidate-resumes', 'candidate-resumes', false, 8388608,
  ARRAY['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
ON CONFLICT (id) DO NOTHING;

-- Existing broad permissive policies cannot grant browser users access to this bucket.
-- Node uses the server-side service role only, after checking the existing HR JWT session.
DROP POLICY IF EXISTS resume_matching_browser_deny ON storage.objects;
CREATE POLICY resume_matching_browser_deny ON storage.objects AS RESTRICTIVE
  FOR ALL TO anon, authenticated
  USING (bucket_id <> 'candidate-resumes') WITH CHECK (bucket_id <> 'candidate-resumes');
-- service_role bypasses RLS; no new public/authenticated permissive policy is created.
