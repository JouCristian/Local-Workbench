BEGIN;

CREATE SCHEMA workbench_private;
REVOKE ALL ON SCHEMA workbench_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA workbench_private TO authenticated;

CREATE TABLE workbench_private.link_approvals (
  cloud_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  local_user_id uuid NOT NULL UNIQUE,
  reserved_account_name text UNIQUE CHECK (reserved_account_name = 'joucristian'),
  approved_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE workbench_private.link_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workbench_private.link_approvals FROM PUBLIC, anon, authenticated;

CREATE TABLE public.workbench_profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  account_name text NOT NULL CHECK (account_name COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$'),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 48 AND display_name !~ '[[:cntrl:]]'),
  avatar_url text CHECK (char_length(avatar_url) <= 2048 AND avatar_url ~ '^https://[^[:space:][:cntrl:]]+$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX workbench_profiles_account_name_ci
  ON public.workbench_profiles (lower(account_name COLLATE "C"));
ALTER TABLE public.workbench_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workbench_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.workbench_profiles TO authenticated;
GRANT INSERT (id, account_name, display_name) ON public.workbench_profiles TO authenticated;
GRANT UPDATE (display_name, avatar_url) ON public.workbench_profiles TO authenticated;

CREATE FUNCTION workbench_private.verified_identity() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users WHERE id = auth.uid() AND email_confirmed_at IS NOT NULL
  );
$$;
REVOKE ALL ON FUNCTION workbench_private.verified_identity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION workbench_private.verified_identity() TO authenticated;

CREATE POLICY workbench_profile_read ON public.workbench_profiles FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) AND (SELECT workbench_private.verified_identity()));
CREATE POLICY workbench_profile_create ON public.workbench_profiles FOR INSERT TO authenticated
  WITH CHECK (id = (SELECT auth.uid()) AND (SELECT workbench_private.verified_identity()));
CREATE POLICY workbench_profile_edit ON public.workbench_profiles FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()) AND (SELECT workbench_private.verified_identity()))
  WITH CHECK (id = (SELECT auth.uid()) AND (SELECT workbench_private.verified_identity()));

CREATE FUNCTION workbench_private.prepare_profile() RETURNS trigger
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
  NEW.display_name := btrim(NEW.display_name);
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION workbench_private.prepare_profile() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER workbench_prepare_profile BEFORE INSERT OR UPDATE ON public.workbench_profiles
  FOR EACH ROW EXECUTE FUNCTION workbench_private.prepare_profile();

-- An authenticated caller can learn only its own administrator-approved pair, without
-- passing any local UID or receiving access to the approvals table.
CREATE FUNCTION public.workbench_link_approval()
RETURNS TABLE(local_user_id uuid, cloud_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a.local_user_id, a.cloud_user_id FROM workbench_private.link_approvals a
  WHERE a.cloud_user_id = auth.uid() AND workbench_private.verified_identity();
$$;
REVOKE ALL ON FUNCTION public.workbench_link_approval() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workbench_link_approval() TO authenticated;

CREATE FUNCTION public.workbench_confirm_link(expected_local_id uuid, expected_name text, new_display_name text)
RETURNS TABLE(local_user_id uuid, cloud_user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  approved_id uuid;
  caller uuid := auth.uid();
  current_name text;
BEGIN
  IF NOT workbench_private.verified_identity() THEN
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
REVOKE ALL ON FUNCTION public.workbench_confirm_link(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workbench_confirm_link(uuid, text, text) TO authenticated;

COMMIT;
