BEGIN;

CREATE FUNCTION workbench_private.jwt_claims() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  raw text := coalesce(
    nullif(current_setting('request.jwt.claims', true), ''),
    nullif(current_setting('request.jwt.claim', true), '')
  );
  parsed jsonb;
BEGIN
  IF raw IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;
  parsed := raw::jsonb;
  IF jsonb_typeof(parsed) <> 'object' THEN
    RETURN '{}'::jsonb;
  END IF;
  RETURN parsed;
EXCEPTION WHEN OTHERS THEN
  RETURN '{}'::jsonb;
END;
$$;
REVOKE ALL ON FUNCTION workbench_private.jwt_claims() FROM PUBLIC, anon, authenticated;

-- Registration OTP, magic-link OTP, invite, and password-recovery sessions must never be
-- accepted as formal business sessions even when a caller invokes PostgREST directly.
CREATE FUNCTION workbench_private.password_authenticated() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  amr jsonb := workbench_private.jwt_claims() -> 'amr';
BEGIN
  IF NOT workbench_private.verified_identity() THEN
    RETURN false;
  END IF;
  IF amr IS NULL OR jsonb_typeof(amr) <> 'array' THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(amr) AS item
    WHERE item ->> 'method' = 'password'
  ) THEN
    RETURN false;
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(amr) AS item
    WHERE item ->> 'method' IN ('otp', 'recovery', 'invite', 'magiclink')
  ) THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION workbench_private.password_authenticated() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION workbench_private.password_authenticated() TO authenticated;

-- Keep display_name intact for cached legacy PWA clients while unifying on account_name.
ALTER TABLE public.workbench_profiles ALTER COLUMN display_name SET DEFAULT '';
GRANT UPDATE (account_name, display_name, avatar_url) ON public.workbench_profiles TO authenticated;

CREATE OR REPLACE FUNCTION workbench_private.prepare_profile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  account_key text;
BEGIN
  NEW.account_name := normalize(btrim(NEW.account_name), NFKC);
  account_key := lower(NEW.account_name COLLATE "C");
  IF (TG_OP = 'INSERT' OR NEW.account_name IS DISTINCT FROM OLD.account_name)
    AND (account_key IN ('admin', 'administrator', 'root', 'support', 'system', 'workbench', 'localworkbench')
    OR (account_key = 'joucristian' AND NOT EXISTS (
      SELECT 1 FROM workbench_private.link_approvals a
      WHERE a.cloud_user_id = NEW.id AND a.reserved_account_name = account_key
    ))) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'workbench_reserved_account_name';
  END IF;
  IF TG_OP = 'INSERT'
    OR NEW.account_name IS DISTINCT FROM OLD.account_name
    OR NEW.display_name IS NULL
    OR btrim(NEW.display_name) = '' THEN
    NEW.display_name := NEW.account_name;
  ELSE
    NEW.display_name := btrim(NEW.display_name);
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

UPDATE public.workbench_profiles
  SET display_name = account_name
  WHERE display_name IS DISTINCT FROM account_name;

DROP POLICY workbench_profile_read ON public.workbench_profiles;
DROP POLICY workbench_profile_create ON public.workbench_profiles;
DROP POLICY workbench_profile_edit ON public.workbench_profiles;

CREATE POLICY workbench_profile_read ON public.workbench_profiles FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) AND (SELECT workbench_private.password_authenticated()));
CREATE POLICY workbench_profile_create ON public.workbench_profiles FOR INSERT TO authenticated
  WITH CHECK (id = (SELECT auth.uid()) AND (SELECT workbench_private.password_authenticated()));
CREATE POLICY workbench_profile_edit ON public.workbench_profiles FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()) AND (SELECT workbench_private.password_authenticated()))
  WITH CHECK (id = (SELECT auth.uid()) AND (SELECT workbench_private.password_authenticated()));

-- Verified signup sessions may validate their chosen account_name before setting a password,
-- without gaining SELECT/INSERT/UPDATE access to profiles or workspace snapshots.
CREATE FUNCTION public.workbench_check_account_name(candidate text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  caller uuid := auth.uid();
  normalized text;
  account_key text;
BEGIN
  IF caller IS NULL OR NOT workbench_private.verified_identity() THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workbench_verification_required';
  END IF;
  normalized := normalize(btrim(coalesce(candidate, '')), NFKC);
  IF normalized COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'workbench_invalid_account_name';
  END IF;
  account_key := lower(normalized COLLATE "C");
  IF account_key IN ('admin', 'administrator', 'root', 'support', 'system', 'workbench', 'localworkbench')
    OR (account_key = 'joucristian' AND NOT EXISTS (
      SELECT 1 FROM workbench_private.link_approvals a
      WHERE a.cloud_user_id = caller AND a.reserved_account_name = account_key
    )) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'workbench_reserved_account_name';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.workbench_profiles p
    WHERE lower(p.account_name COLLATE "C") = account_key
      AND p.id <> caller
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'workbench_account_name_taken';
  END IF;
  RETURN normalized;
END;
$$;
REVOKE ALL ON FUNCTION public.workbench_check_account_name(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workbench_check_account_name(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.workbench_link_approval()
RETURNS TABLE(local_user_id uuid, cloud_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a.local_user_id, a.cloud_user_id FROM workbench_private.link_approvals a
  WHERE a.cloud_user_id = auth.uid() AND workbench_private.password_authenticated();
$$;

CREATE OR REPLACE FUNCTION public.workbench_confirm_link(expected_local_id uuid, expected_name text, new_display_name text)
RETURNS TABLE(local_user_id uuid, cloud_user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  approved_id uuid;
  caller uuid := auth.uid();
  current_name text;
BEGIN
  IF NOT workbench_private.password_authenticated() THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workbench_link_denied';
  END IF;
  SELECT a.local_user_id INTO approved_id FROM workbench_private.link_approvals a
    WHERE a.cloud_user_id = caller FOR SHARE;
  SELECT p.account_name INTO current_name FROM public.workbench_profiles p
    WHERE p.id = caller FOR UPDATE;
  IF approved_id IS NULL OR approved_id IS DISTINCT FROM expected_local_id
     OR current_name IS NULL OR current_name IS DISTINCT FROM expected_name THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workbench_link_denied';
  END IF;
  UPDATE public.workbench_profiles p SET display_name = new_display_name
    WHERE p.id = caller AND p.display_name IS DISTINCT FROM new_display_name;
  RETURN QUERY SELECT approved_id, caller;
END;
$$;

-- Existing administrator-approved pairs keep their legacy local_user_id; new accounts with an
-- initialized profile automatically own a workspace keyed by their immutable cloud UID.
CREATE FUNCTION workbench_private.authorized_local_workspace() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  caller uuid := auth.uid();
  resolved uuid;
BEGIN
  IF caller IS NULL OR NOT workbench_private.password_authenticated() THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.workbench_profiles p WHERE p.id = caller) THEN
    RETURN NULL;
  END IF;
  SELECT a.local_user_id INTO resolved
    FROM workbench_private.link_approvals a WHERE a.cloud_user_id = caller;
  IF resolved IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM workbench_private.link_approvals a
      WHERE a.local_user_id = caller AND a.cloud_user_id <> caller
    ) THEN
      RETURN NULL;
    END IF;
    resolved := caller;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.workbench_workspace_snapshots s
    WHERE s.owner_id = caller AND s.local_user_id <> resolved
  ) THEN
    RETURN NULL;
  END IF;
  RETURN resolved;
END;
$$;
REVOKE ALL ON FUNCTION workbench_private.authorized_local_workspace() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION workbench_private.authorized_local_workspace() TO authenticated;

CREATE FUNCTION public.workbench_workspace_identity()
RETURNS TABLE(cloud_user_id uuid, local_user_id uuid, account_name text, legacy_approved boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  caller uuid := auth.uid();
  resolved_local uuid;
  resolved_name text;
  has_legacy boolean;
BEGIN
  IF NOT workbench_private.password_authenticated() THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workbench_password_session_required';
  END IF;
  SELECT p.account_name INTO resolved_name
    FROM public.workbench_profiles p WHERE p.id = caller;
  IF resolved_name IS NULL THEN
    RETURN;
  END IF;
  SELECT a.local_user_id INTO resolved_local
    FROM workbench_private.link_approvals a WHERE a.cloud_user_id = caller;
  has_legacy := resolved_local IS NOT NULL;
  IF resolved_local IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM workbench_private.link_approvals a
      WHERE a.local_user_id = caller AND a.cloud_user_id <> caller
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workbench_workspace_mapping_conflict';
    END IF;
    resolved_local := caller;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.workbench_workspace_snapshots s
    WHERE s.owner_id = caller AND s.local_user_id <> resolved_local
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workbench_workspace_mapping_conflict';
  END IF;
  RETURN QUERY SELECT caller, resolved_local, resolved_name, has_legacy;
END;
$$;
REVOKE ALL ON FUNCTION public.workbench_workspace_identity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workbench_workspace_identity() TO authenticated;

CREATE OR REPLACE FUNCTION workbench_private.workspace_sync_approved(source_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT source_id IS NOT NULL
    AND source_id = workbench_private.authorized_local_workspace();
$$;

CREATE OR REPLACE FUNCTION public.workbench_publish_workspace(
  source_id uuid, base_revision bigint, submission_id uuid, document jsonb
) RETURNS TABLE (revision bigint, write_id uuid, synced_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  caller uuid := auth.uid();
  authorized_id uuid;
BEGIN
  IF NOT workbench_private.password_authenticated() THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workbench_sync_not_approved';
  END IF;
  PERFORM 1 FROM public.workbench_profiles p WHERE p.id = caller FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workbench_sync_not_approved';
  END IF;
  SELECT a.local_user_id INTO authorized_id
    FROM workbench_private.link_approvals a
    WHERE a.cloud_user_id = caller FOR SHARE;
  IF authorized_id IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM workbench_private.link_approvals a
      WHERE a.local_user_id = caller AND a.cloud_user_id <> caller
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workbench_sync_not_approved';
    END IF;
    authorized_id := caller;
  END IF;
  IF source_id IS NULL OR source_id IS DISTINCT FROM authorized_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workbench_sync_not_approved';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.workbench_workspace_snapshots s
    WHERE s.owner_id = caller AND s.local_user_id <> source_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workbench_sync_not_approved';
  END IF;
  IF base_revision IS NULL OR base_revision < 0 OR submission_id IS NULL OR document IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'workbench_sync_invalid_request';
  END IF;

  IF base_revision = 0 THEN
    RETURN QUERY INSERT INTO public.workbench_workspace_snapshots AS s
      (owner_id, local_user_id, revision, write_id, workspace)
    VALUES (caller, source_id, 1, submission_id, document)
    ON CONFLICT (owner_id) DO NOTHING
    RETURNING s.revision, s.write_id, s.synced_at;
  ELSE
    RETURN QUERY UPDATE public.workbench_workspace_snapshots s
      SET revision = s.revision + 1, write_id = submission_id, workspace = document, synced_at = now()
      WHERE s.owner_id = caller AND s.local_user_id = source_id AND s.revision = base_revision
        AND s.write_id <> submission_id
      RETURNING s.revision, s.write_id, s.synced_at;
  END IF;
  IF FOUND THEN RETURN; END IF;

  RETURN QUERY SELECT s.revision, s.write_id, s.synced_at
    FROM public.workbench_workspace_snapshots s
    WHERE s.owner_id = caller AND s.local_user_id = source_id
      AND s.write_id = submission_id AND s.workspace = document;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'workbench_sync_revision_conflict';
  END IF;
END;
$$;

COMMIT;
