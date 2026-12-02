BEGIN;

CREATE TABLE workbench_private.signup_email_allowlist (
  email_sha256 text PRIMARY KEY CHECK (email_sha256 ~ '^[a-f0-9]{64}$')
);

ALTER TABLE workbench_private.signup_email_allowlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workbench_private.signup_email_allowlist FROM PUBLIC, anon, authenticated, supabase_auth_admin;

CREATE FUNCTION workbench_private.restrict_workbench_signup(event jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  email text := lower(btrim(event #>> '{user,email}') COLLATE "C");
BEGIN
  IF email IS NOT NULL AND char_length(email) BETWEEN 1 AND 254
    AND EXISTS (
      SELECT 1 FROM workbench_private.signup_email_allowlist a
      WHERE a.email_sha256 = encode(sha256(convert_to(email, 'UTF8')), 'hex')
    ) THEN
    RETURN '{}'::jsonb;
  END IF;
  RETURN jsonb_build_object(
    'error', jsonb_build_object('http_code', 403, 'message', 'workbench_signup_restricted')
  );
END;
$$;

REVOKE ALL ON FUNCTION workbench_private.restrict_workbench_signup(jsonb) FROM PUBLIC, anon, authenticated, supabase_auth_admin;
GRANT USAGE ON SCHEMA workbench_private TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION workbench_private.restrict_workbench_signup(jsonb) TO supabase_auth_admin;

COMMIT;
