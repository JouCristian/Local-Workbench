begin;
create table public.workbench_planner_settings(
 owner_id uuid primary key references auth.users on delete cascade default auth.uid(),
 alerts text not null check(length(alerts)<=80 and (alerts='' or alerts ~ '^(-1|0|5|15|30|60|1440)(,(-1|0|5|15|30|60|1440))*$'))
);
alter table public.workbench_planner_settings enable row level security;
revoke all on public.workbench_planner_settings from public,anon,authenticated;
grant select,insert,update on public.workbench_planner_settings to authenticated;
create policy own_settings on public.workbench_planner_settings for all to authenticated using(owner_id=(select auth.uid())) with check(owner_id=(select auth.uid()));

create table workbench_private.recycle(
 owner_id uuid references auth.users on delete cascade,
 source_id uuid not null,
 bucket text not null,
 record_id text not null,
 ticket uuid not null default gen_random_uuid() unique,
 removed timestamptz not null default now(),
 payload jsonb not null,
 parent_ticket uuid references workbench_private.recycle(ticket) on delete set null on update set null,
 primary key(owner_id,source_id,bucket,record_id)
);
revoke all on workbench_private.recycle from public,anon,authenticated;
alter table workbench_private.recycle enable row level security;

-- Preserve mobile-only keys when an older client publishes its fixed column set.
create function workbench_private.track_workspace() returns trigger
language plpgsql security definer set search_path='' as $$
declare k text; extra text[]; merged jsonb;
begin
 if new.local_user_id<>old.local_user_id or new.owner_id<>old.owner_id then return new; end if;
 foreach k in array array['projects','stages','tasks','schedules','events'] loop
   if new.workspace->k=old.workspace->k then continue; end if;
   if k in ('tasks','schedules') then
     extra:=case when k='tasks' then array['urgency','estimated_minutes'] else array['place','address','leave_minutes','alerts'] end;
     select jsonb_agg(coalesce((select jsonb_object_agg(f,x->f) from unnest(extra) f where x?f and (f<>'urgency' or y->>'priority'='high')),'{}'::jsonb)||y order by pos)
       into merged from jsonb_array_elements(new.workspace->k) with ordinality a(y,pos)
       left join jsonb_array_elements(old.workspace->k) b(x) on x->>'id'=y->>'id';
     if merged is not null then new.workspace:=jsonb_set(new.workspace,array[k],merged); end if;
   end if;
   insert into workbench_private.recycle(owner_id,source_id,bucket,record_id,payload)
   select old.owner_id,old.local_user_id,k,x->>'id',x from jsonb_array_elements(old.workspace->k) b(x)
   where x->>'id' is not null and not exists(select 1 from jsonb_array_elements(new.workspace->k) a(y) where y->>'id'=x->>'id')
   on conflict(owner_id,source_id,bucket,record_id) do update set ticket=gen_random_uuid(),removed=now(),payload=excluded.payload,parent_ticket=null;
   -- A complete cross-midnight deletion has one head and UUIDv8 continuation rows.
   if k='schedules' then
     update workbench_private.recycle part set parent_ticket=head.ticket
     from workbench_private.recycle head
     where head.owner_id=old.owner_id and head.source_id=old.local_user_id and head.bucket=k and head.removed=now()
       and part.owner_id=head.owner_id and part.source_id=head.source_id and part.bucket=k and part.removed=head.removed
       and substring(head.record_id,15,1)<>'8' and substring(part.record_id,15,1)='8'
       and overlay(left(head.record_id,30) placing '8' from 15 for 1)=left(part.record_id,30)
       and head.payload->>'created_at'=part.payload->>'created_at' and head.payload->>'title'=part.payload->>'title';
   end if;
   delete from workbench_private.recycle r using jsonb_array_elements(new.workspace->k) a(y)
   where r.owner_id=new.owner_id and r.source_id=new.local_user_id and r.bucket=k and r.record_id=y->>'id';
 end loop;
 return new;
end $$;
revoke all on function workbench_private.track_workspace() from public,anon,authenticated;
create trigger workbench_changes before update of workspace on public.workbench_workspace_snapshots for each row execute function workbench_private.track_workspace();

create function public.workbench_bin(command text, tickets uuid[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); src uuid:=workbench_private.authorized_local_workspace(); doc jsonb; rev bigint; r record; n int:=0; item jsonb;
begin
 if u is null or src is null or command is null or command not in ('list','restore','purge') then raise exception 'access denied'; end if;
 if command<>'list' then
   if coalesce(cardinality(tickets),0) not between 1 and 250 then raise exception 'invalid selection'; end if;
   select workspace,revision into strict doc,rev from public.workbench_workspace_snapshots where owner_id=u and local_user_id=src for update;
   for r in select * from workbench_private.recycle where owner_id=u and source_id=src and coalesce(parent_ticket,ticket)=any(tickets) and removed>now()-interval '30 days' order by array_position(array['projects','stages','tasks','schedules','events'],bucket),parent_ticket nulls last for update loop
     if r.parent_ticket is null then n:=n+1;end if;
     if command='purge' then delete from workbench_private.recycle where ticket=r.ticket; continue; end if;
     item:=r.payload;
     if item->>'project_id' is not null and not exists(select 1 from jsonb_array_elements(doc->'projects') p where p->>'id'=item->>'project_id' and p->>'archived_at' is null) then raise exception '请先恢复或取消归档关联项目'; end if;
     if item->>'stage_id' is not null and not exists(select 1 from jsonb_array_elements(doc->'stages') p where p->>'id'=item->>'stage_id' and p->>'project_id'=item->>'project_id') then raise exception '请先恢复关联阶段'; end if;
     if item->>'task_id' is not null and not exists(select 1 from jsonb_array_elements(doc->'tasks') p where p->>'id'=item->>'task_id' and p->>'archived_at' is null) then raise exception '请先恢复或取消归档关联任务'; end if;
     if exists(select 1 from jsonb_array_elements(doc->r.bucket) p where p->>'id'=r.record_id or
      (r.bucket='tasks' and p->>'archived_at' is null and (p->>'project_id') is not distinct from (item->>'project_id') and (p->>'stage_id') is not distinct from (item->>'stage_id') and lower(regexp_replace(p->>'title','[[:space:]]','','g'))=lower(regexp_replace(item->>'title','[[:space:]]','','g'))) or
      (r.bucket='schedules' and p->>'date'=item->>'date' and p->>'period'=item->>'period' and (p->>'start_time') is not distinct from (item->>'start_time') and coalesce(p->>'task_id',lower(p->>'title'))=coalesce(item->>'task_id',lower(item->>'title')))) then raise exception '已存在相同任务或日程'; end if;
     doc:=jsonb_set(doc,array[r.bucket],(doc->r.bucket)||jsonb_build_array(item||jsonb_build_object('updated_at',to_char(now() at time zone 'utc','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))));
   end loop;
   if n<>cardinality(tickets) then raise exception '记录已过期或发生变化，请刷新';end if;
   if command='restore' then perform public.workbench_publish_workspace(src,rev,gen_random_uuid(),doc);end if;
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object('ticket',ticket,'bucket',bucket,'title',left(payload->>'title',300),'expires',removed+interval '30 days') order by removed desc) from workbench_private.recycle where owner_id=u and source_id=src and parent_ticket is null and removed>now()-interval '30 days'),'[]'::jsonb);
end $$;
revoke all on function public.workbench_bin(text,uuid[]) from public,anon;
grant execute on function public.workbench_bin(text,uuid[]) to authenticated;
select cron.schedule('workbench-recycle-expire','17 * * * *',$job$delete from workbench_private.recycle where removed<=now()-interval '30 days'$job$);

create or replace function public.workbench_reminder_projection(account uuid) returns jsonb
language sql stable security definer set search_path='' as $$
select jsonb_build_object(
 'defaults',(select alerts from public.workbench_planner_settings where owner_id=account),
 'projects',coalesce((select jsonb_agg(jsonb_build_object('id', x->'id', 'title', left(x->>'title',100), 'archived_at', x->'archived_at')) from jsonb_array_elements(s.workspace->'projects') as x),'[]'::jsonb),
 'tasks',coalesce((select jsonb_agg(jsonb_build_object('id', x->'id', 'title', left(x->>'title',100), 'project_id', x->'project_id', 'status',x->'status','priority',x->'priority','urgency',x->'urgency', 'due_date', x->'due_date', 'due_time', x->'due_time', 'archived_at', x->'archived_at')) from jsonb_array_elements(s.workspace->'tasks') as x),'[]'::jsonb),
 'stages',coalesce((select jsonb_agg(jsonb_build_object('project_id', x->'project_id', 'end_date', x->'end_date')) from jsonb_array_elements(s.workspace->'stages') as x),'[]'::jsonb),
 'schedules',coalesce((select jsonb_agg(jsonb_build_object('id', x->'id', 'title', left(x->>'title',100), 'date', x->'date', 'task_id', x->'task_id', 'completed_at', x->'completed_at', 'period',x->'period','alerts',x->'alerts','leave_minutes',x->'leave_minutes', 'start_time', x->'start_time', 'end_time', x->'end_time')) from jsonb_array_elements(s.workspace->'schedules') as x),'[]'::jsonb)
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
