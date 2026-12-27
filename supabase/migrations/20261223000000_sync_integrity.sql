begin;
-- Fast revision check: skip the large JSON payload and row lock on unchanged polls.
create or replace function public.workbench_focus_sync(account uuid, action text default 'read', epoch integer default null, previous text default null, entry jsonb default null, known bigint default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; base bigint;
begin
 if account is null or account is distinct from auth.uid() then raise exception 'unauthorized'; end if;
 if action='read' and known is not null and exists(
  select 1 from workbench_private.growth where owner_id=account and focus_revision=known and focus_epoch=epoch
 ) then return null; end if;
 if action in ('save','delete') and known is not null then
   perform 1 from public.workbench_workspace_snapshots where owner_id=account for share;
   select focus_revision into base from workbench_private.growth where owner_id=account for update;
 end if;
 result=public.workbench_focus(account,action,epoch,previous,entry);
 if base=known then
   return (result-'records')||jsonb_build_object('patch',jsonb_build_object(entry->>'id',result->'records'->(entry->>'id')));
 end if;
 return result;
end $$;
revoke all on function public.workbench_focus_sync(uuid,text,integer,text,jsonb,bigint) from public,anon;
grant execute on function public.workbench_focus_sync(uuid,text,integer,text,jsonb,bigint) to authenticated;

-- Never let old daily-total clients overwrite days now managed by the session ledger.
create or replace function workbench_private.guard_actual() returns trigger language plpgsql set search_path='' as $$
begin
 if new.actual is distinct from old.actual and new.focus_epoch=old.focus_epoch and new.focus_revision=old.focus_revision then
   if exists(select 1 from jsonb_each(old.focus_rows) r cross join lateral jsonb_array_elements(r.value->'minutes') m
     where new.actual->(m->>'day') is distinct from old.actual->(m->>'day')) then raise exception 'focus_changed'; end if;
   new.focus_revision=old.focus_revision+1;
 end if;
 return new;
end $$;
revoke all on function workbench_private.guard_actual() from public,anon,authenticated;
create trigger verify_actual before update of actual on workbench_private.growth
 for each row execute function workbench_private.guard_actual();

create table workbench_private.assistant_data (
 owner_id uuid references workbench_private.growth(owner_id) on delete cascade,
 section text not null, version uuid not null, payload jsonb not null, primary key(owner_id,section)
);
revoke all on workbench_private.assistant_data from public,anon,authenticated;
create or replace function workbench_private.clear_assistant() returns trigger language plpgsql set search_path='' as $$
begin
 if new.cleared then delete from workbench_private.assistant_data where owner_id=new.owner_id; end if;
 return new;
end $$;
revoke all on function workbench_private.clear_assistant() from public,anon,authenticated;
create trigger reset_assistant after update of cleared on workbench_private.growth for each row execute function workbench_private.clear_assistant();
create or replace function public.workbench_assistant_sync(account uuid, kind text, known uuid default null, payload jsonb default null, epoch integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare rec workbench_private.assistant_data; generation integer;
begin
 if account is null or account is distinct from auth.uid() then raise exception 'unauthorized'; end if;
 if kind is null or kind not in ('history','memory') then raise exception 'invalid_section'; end if;
 select focus_epoch into generation from workbench_private.growth where owner_id=account for update;
 if not found then raise exception 'missing_workspace'; end if;
 select * into rec from workbench_private.assistant_data a where a.owner_id=account and a.section=kind;
 if payload is not null then
   if epoch is distinct from generation or known is distinct from rec.version then raise exception 'assistant_changed'; end if;
   if pg_column_size(payload)>12582912 or jsonb_typeof(payload->(case when kind='history' then 'threads' else 'items' end)) is distinct from 'array' then raise exception 'invalid_payload'; end if;
   insert into workbench_private.assistant_data values(account,kind,gen_random_uuid(),payload)
   on conflict(owner_id,section) do update set payload=excluded.payload,version=excluded.version returning * into rec;
   return jsonb_build_object('version',rec.version,'epoch',generation);
 end if;
 return jsonb_build_object('version',rec.version,'epoch',generation,'value',case when known is distinct from rec.version then rec.payload end);
end $$;
revoke all on function public.workbench_assistant_sync(uuid,text,uuid,jsonb,integer) from public,anon;
grant execute on function public.workbench_assistant_sync(uuid,text,uuid,jsonb,integer) to authenticated;
notify pgrst,'reload schema';
commit;
