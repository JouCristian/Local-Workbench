begin;
-- Called only by the action endpoint after checking the signed-in identity and email OTP.
create function public.workbench_clear_verified(account uuid, expected_revision bigint)
returns void language plpgsql security definer set search_path='' as $$
declare rev bigint;
begin
 if account is null or expected_revision is null or expected_revision < 0 then
   raise exception 'invalid_request';
 end if;
 select revision into rev from public.workbench_workspace_snapshots where owner_id=account for update;
 if coalesce(rev,0) <> expected_revision then raise exception 'workspace_changed'; end if;
 -- Keep the revision monotone. Stale sync clients must not overwrite the cleared snapshot.
 update public.workbench_workspace_snapshots set
   workspace='{"tasks":[],"schedules":[],"stages":[],"projects":[],"events":[]}'::jsonb,
   revision=revision+1,write_id=gen_random_uuid(),synced_at=now()
 where owner_id=account;
 -- The snapshot trigger archives deleted records in the same transaction.
 delete from workbench_private.recycle where owner_id=account;
 delete from public.workbench_reminder_marks where owner_id=account;
 delete from public.workbench_planner_settings where owner_id=account;
 update public.workbench_push_devices set sent='{}',since_at=now() where owner_id=account;
end $$;
revoke all on function public.workbench_clear_verified(uuid,bigint) from public, anon, authenticated;
grant execute on function public.workbench_clear_verified(uuid,bigint) to service_role;
notify pgrst,'reload schema';
commit;
