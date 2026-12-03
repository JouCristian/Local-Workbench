BEGIN;

CREATE TABLE public.workbench_profile_avatars (
  owner_id uuid PRIMARY KEY REFERENCES public.workbench_profiles(id) ON DELETE CASCADE,
  -- A null value records an explicit reset. No row preserves an existing local-only avatar.
  image text CHECK (
    octet_length(image) <= 400000
    AND image COLLATE "C" ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$'
  ),
  image_etag text GENERATED ALWAYS AS (md5(coalesce(image, ''))) STORED
);

ALTER TABLE public.workbench_profile_avatars ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workbench_profile_avatars FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT (owner_id, image), UPDATE (owner_id, image)
  ON public.workbench_profile_avatars TO authenticated;

CREATE POLICY workbench_avatar_read ON public.workbench_profile_avatars FOR SELECT TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND (SELECT workbench_private.password_authenticated()));
CREATE POLICY workbench_avatar_create ON public.workbench_profile_avatars FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()) AND (SELECT workbench_private.password_authenticated()));
CREATE POLICY workbench_avatar_update ON public.workbench_profile_avatars FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND (SELECT workbench_private.password_authenticated()))
  WITH CHECK (owner_id = (SELECT auth.uid()) AND (SELECT workbench_private.password_authenticated()));

COMMIT;
