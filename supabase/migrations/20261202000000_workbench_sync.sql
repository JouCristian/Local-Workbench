BEGIN;

CREATE TABLE public.workbench_workspace_snapshots (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  local_user_id uuid NOT NULL UNIQUE,
  revision bigint NOT NULL CHECK (revision > 0),
  write_id uuid NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  workspace jsonb NOT NULL CHECK (
    jsonb_typeof(workspace) = 'object'
    AND workspace ?& ARRAY['projects', 'stages', 'tasks', 'schedules', 'events']
    AND workspace - ARRAY['projects', 'stages', 'tasks', 'schedules', 'events'] = '{}'::jsonb
    AND jsonb_typeof(workspace->'projects') = 'array'
    AND jsonb_typeof(workspace->'stages') = 'array'
    AND jsonb_typeof(workspace->'tasks') = 'array'
    AND jsonb_typeof(workspace->'schedules') = 'array'
    AND jsonb_typeof(workspace->'events') = 'array'
    AND octet_length(workspace::text) <= 8388608
  )
);

CREATE FUNCTION workbench_private.workspace_sync_approved(source_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT workbench_private.verified_identity() AND EXISTS (
    SELECT 1 FROM workbench_private.link_approvals a
    WHERE a.cloud_user_id = auth.uid() AND a.local_user_id = source_id
  );
$$;
REVOKE ALL ON FUNCTION workbench_private.workspace_sync_approved(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION workbench_private.workspace_sync_approved(uuid) TO authenticated;

ALTER TABLE public.workbench_workspace_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workbench_workspace_snapshots FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.workbench_workspace_snapshots TO authenticated;
CREATE POLICY workbench_workspace_read ON public.workbench_workspace_snapshots FOR SELECT TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND workbench_private.workspace_sync_approved(local_user_id));

CREATE FUNCTION public.workbench_publish_workspace(
  source_id uuid, base_revision bigint, submission_id uuid, document jsonb
) RETURNS TABLE (revision bigint, write_id uuid, synced_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  caller uuid := auth.uid();
BEGIN
  IF NOT workbench_private.verified_identity() THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workbench_sync_not_approved';
  END IF;
  PERFORM 1 FROM workbench_private.link_approvals a
    WHERE a.cloud_user_id = caller AND a.local_user_id = source_id FOR SHARE;
  IF NOT FOUND THEN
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
REVOKE ALL ON FUNCTION public.workbench_publish_workspace(uuid,bigint,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workbench_publish_workspace(uuid,bigint,uuid,jsonb) TO authenticated;

COMMIT;
