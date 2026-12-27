begin;
create table workbench_private.growth (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 completions jsonb not null default '{}',
 delays jsonb not null default '{}',
 actual jsonb not null default '{}',
 reports jsonb not null default '{}',
 cleared boolean not null default false
);
revoke all on workbench_private.growth from public, anon, authenticated;

-- Track both mobile and desktop writes inside the snapshot transaction.
create function workbench_private.capture_growth() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 prior jsonb := case when tg_op='UPDATE' then old.workspace->'tasks' else '[]'::jsonb end;
 finished jsonb;
 reopened text[];
 postponed integer;
 day_key text := to_char(now() at time zone 'Asia/Shanghai','YYYY-MM-DD');
begin
 if prior = new.workspace->'tasks' then return new; end if;
 with changes as (
   select n->>'id' id, n, p from jsonb_array_elements(new.workspace->'tasks') n
   left join jsonb_array_elements(prior) p on p->>'id'=n->>'id'
 )
 select coalesce(jsonb_object_agg(id,day_key) filter(where n->>'status'='done'
    and (p->>'status' in ('todo','doing') or (p is null and tg_op='UPDATE' and
    left(n->>'created_at',10)=to_char(now() at time zone 'UTC','YYYY-MM-DD')))), '{}'),
   coalesce(array_agg(id) filter(where n->>'status'<>'done'),array[]::text[]),
   count(*) filter(where (n->>'due_date')||coalesce(n->>'due_time','23:59') >
                         (p->>'due_date')||coalesce(p->>'due_time','23:59'))
 into finished,reopened,postponed from changes where id is not null;
 insert into workbench_private.growth(owner_id) values(new.owner_id) on conflict do nothing;
 update workbench_private.growth set
 completions=(completions-reopened)||finished,
 delays=case when postponed>0 then jsonb_set(delays,array[day_key],to_jsonb(coalesce((delays->>day_key)::int,0)+postponed)) else delays end
 where owner_id=new.owner_id;
 return new;
end $$;
revoke all on function workbench_private.capture_growth() from public,anon,authenticated;
create trigger growth_snapshot after insert or update of workspace on public.workbench_workspace_snapshots
 for each row execute function workbench_private.capture_growth();

create function public.workbench_growth(account uuid, field text default null, item text default null, payload jsonb default null, legacy boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g workbench_private.growth;
begin
 if account is null or account is distinct from auth.uid() then raise exception 'unauthorized'; end if;
 perform 1 from public.workbench_workspace_snapshots where owner_id=account for share;
 if not found then raise exception 'missing_workspace'; end if;
 insert into workbench_private.growth(owner_id) values(account) on conflict do nothing;
 select * into g from workbench_private.growth where owner_id=account for update;
 if field is null then
   return jsonb_build_object('completions',g.completions,'actual',g.actual,'delays',g.delays,'cleared',g.cleared);
 end if;
 if item is null or (legacy and g.cleared) then return null; end if;
 if field='report' and item ~ '^[123]:[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
   if payload is not null and jsonb_typeof(payload->'text')='string' and octet_length(payload::text)<=65536 and (not legacy or not (g.reports ? item)) then
     update workbench_private.growth set reports=jsonb_set(reports,array[item],payload) where owner_id=account;
     return payload;
   end if;
   return g.reports->item;
 end if;
 if item ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and jsonb_typeof(payload)='number' and (payload::text)::integer between 0 and 1440 then
   if field='actual' then
     if legacy and g.actual ? item then return g.actual->item; end if;
     update workbench_private.growth set actual=jsonb_set(actual,array[item],payload) where owner_id=account;
   elsif field='delays' and legacy then
     if g.delays ? item then return g.delays->item; end if;
     update workbench_private.growth set delays=jsonb_set(delays,array[item],payload) where owner_id=account;
   else raise exception 'invalid_field'; end if;
   return payload;
 end if;
 raise exception 'invalid_request';
end $$;
revoke all on function public.workbench_growth(uuid,text,text,jsonb,boolean) from public,anon;
grant execute on function public.workbench_growth(uuid,text,text,jsonb,boolean) to authenticated;

create or replace function public.workbench_clear_verified(account uuid, expected_revision bigint)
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
 insert into workbench_private.growth(owner_id,cleared) values(account,true)
 on conflict(owner_id) do update set actual='{}',delays='{}',reports='{}',completions='{}',cleared=true;
 delete from workbench_private.recycle where owner_id=account;
 delete from public.workbench_reminder_marks where owner_id=account;
 delete from public.workbench_planner_settings where owner_id=account;
 update public.workbench_push_devices set sent='{}',since_at=now() where owner_id=account;
end $$;
revoke all on function public.workbench_clear_verified(uuid,bigint) from public, anon, authenticated;
grant execute on function public.workbench_clear_verified(uuid,bigint) to service_role;
notify pgrst,'reload schema';
commit;
