begin;
alter table public.workbench_push_devices add column if not exists show_title boolean not null default false;
alter table public.workbench_push_devices add column if not exists item_links boolean not null default false;
grant insert(item_links) on public.workbench_push_devices to authenticated;
grant update(show_title,item_links) on public.workbench_push_devices to authenticated;
-- Resolve the same protected legacy mapping or self-owned workspace as workbench_workspace_identity.
create or replace function public.workbench_reminder_projection(account uuid) returns jsonb
language sql stable security definer set search_path='' as $$
select jsonb_build_object(
 'projects',coalesce((select jsonb_agg(jsonb_build_object('id', x->'id', 'title', left(x->>'title',100), 'archived_at', x->'archived_at')) from jsonb_array_elements(s.workspace->'projects') as x),'[]'::jsonb),
 'tasks',coalesce((select jsonb_agg(jsonb_build_object('id', x->'id', 'title', left(x->>'title',100), 'project_id', x->'project_id', 'status', x->'status', 'due_date', x->'due_date', 'due_time', x->'due_time', 'archived_at', x->'archived_at')) from jsonb_array_elements(s.workspace->'tasks') as x),'[]'::jsonb),
 'stages',coalesce((select jsonb_agg(jsonb_build_object('project_id', x->'project_id', 'end_date', x->'end_date')) from jsonb_array_elements(s.workspace->'stages') as x),'[]'::jsonb),
 'schedules',coalesce((select jsonb_agg(jsonb_build_object('id', x->'id', 'title', left(x->>'title',100), 'date', x->'date', 'task_id', x->'task_id', 'completed_at', x->'completed_at', 'period', x->'period', 'start_time', x->'start_time', 'end_time', x->'end_time')) from jsonb_array_elements(s.workspace->'schedules') as x),'[]'::jsonb)
) from public.workbench_workspace_snapshots s
join public.workbench_profiles p on p.id=s.owner_id
left join workbench_private.link_approvals a on a.cloud_user_id=s.owner_id
where s.owner_id=account and s.local_user_id=coalesce(a.local_user_id,account)
and (a.local_user_id is not null or not exists (
 select 1 from workbench_private.link_approvals other where other.local_user_id=account and other.cloud_user_id<>account
))
and exists(select 1 from public.workbench_push_devices d where d.owner_id=account)
$$;
revoke all on function public.workbench_reminder_projection(uuid) from public,anon,authenticated;
grant execute on function public.workbench_reminder_projection(uuid) to service_role;
commit;
