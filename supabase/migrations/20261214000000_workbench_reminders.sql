begin;
create extension if not exists pg_cron;
create extension if not exists pg_net;
create table public.workbench_reminder_marks(
 owner_id uuid references auth.users on delete cascade default auth.uid(),
 slot text check(length(slot)<=180), state text not null check(state in ('skip','cancel','ignore')),
 primary key(owner_id,slot)
);
create table public.workbench_push_devices(
 owner_id uuid references auth.users on delete cascade default auth.uid(),
 endpoint text check(length(endpoint)<=1800), keys jsonb not null check(pg_column_size(keys)<1024),
 zone text not null check(length(zone)<=64), since_at timestamptz not null default now(),
 sent text[] not null default '{}', primary key(owner_id,endpoint)
);
create table public.workbench_push_config(
 id boolean primary key default true check(id), token text not null default encode(extensions.gen_random_bytes(32),'hex'), vapid jsonb
);
insert into public.workbench_push_config default values;
alter table public.workbench_push_config enable row level security;
revoke all on public.workbench_push_config from public,anon,authenticated;
grant all on public.workbench_push_config to service_role;
alter table public.workbench_push_devices enable row level security;
revoke all on public.workbench_push_devices from public,anon,authenticated;
grant all on public.workbench_push_devices to service_role;
create policy own_rows on public.workbench_push_devices for all to authenticated using(owner_id=(select auth.uid())) with check(owner_id=(select auth.uid()));
alter table public.workbench_reminder_marks enable row level security;
revoke all on public.workbench_reminder_marks from public,anon,authenticated;
grant all on public.workbench_reminder_marks to service_role;
create policy own_rows on public.workbench_reminder_marks for all to authenticated using(owner_id=(select auth.uid())) with check(owner_id=(select auth.uid()));
grant select,insert,update,delete on public.workbench_reminder_marks to authenticated;
grant select,delete,insert(owner_id,endpoint,keys,zone) on public.workbench_push_devices to authenticated;
select cron.schedule('workbench-reminders','*/5 * * * *',$job$
 select net.http_post(url:='https://lctptnppavcyuobfgkkt.supabase.co/functions/v1/workbench-reminders',
 headers:=jsonb_build_object('x-job-token',token),body:='{}'::jsonb, timeout_milliseconds:=30000)
 from public.workbench_push_config where exists(select 1 from public.workbench_push_devices)
$job$);
commit;
