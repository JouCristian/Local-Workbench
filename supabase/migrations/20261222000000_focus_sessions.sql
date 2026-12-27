begin;
alter table workbench_private.growth
 add column focus_rows jsonb not null default '{}',
 add column focus_epoch integer not null default 0,
 add column focus_revision bigint not null default 0;

-- Verified reset writes cleared even on subsequent resets.
create function workbench_private.clear_focus() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.cleared then
   new.focus_rows='{}';
   new.focus_epoch=old.focus_epoch+1;
   new.focus_revision=old.focus_revision+1;
 end if;
 return new;
end $$;
revoke all on function workbench_private.clear_focus() from public,anon,authenticated;
create trigger reset_focus before update of cleared on workbench_private.growth
for each row execute function workbench_private.clear_focus();

create function public.workbench_focus(account uuid, action text default 'read', epoch integer default null, previous text default null, entry jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 g workbench_private.growth;
 k text;
 prior jsonb;
 r jsonb;
 delta record;
 n integer;
 dirty boolean := false;
begin
 if account is null or account is distinct from auth.uid() then raise exception 'unauthorized'; end if;
 perform 1 from public.workbench_workspace_snapshots where owner_id=account for share;
 if not found then raise exception 'missing_workspace'; end if;
 insert into workbench_private.growth(owner_id) values(account) on conflict do nothing;
 select * into g from workbench_private.growth where owner_id=account for update;
 if action='import' then
   -- Legacy minutes already count towards growth. Tombstones prevent resurrection.
   if g.focus_epoch=0 then
     for r in select value from jsonb_array_elements(entry) loop
       k=r->>'id';
       if k is not null and not (g.focus_rows ? k) and jsonb_typeof(r->'minutes')='array' and not exists(
         select 1 from jsonb_array_elements(r->'minutes') m
         where (m->>'minutes')::int + coalesce((
           select sum((hist->>'minutes')::int)
           from jsonb_each(g.focus_rows) old_row
           cross join lateral jsonb_array_elements(old_row.value->'minutes') hist
           where hist->>'day'=m->>'day'
         ),0)>coalesce((g.actual->>(m->>'day'))::int,0)
       ) then
         g.focus_rows=jsonb_set(g.focus_rows,array[k],r);
         dirty=true;
       end if;
     end loop;
   end if;
 elsif action in ('save','delete') then
   if epoch is distinct from g.focus_epoch then raise exception 'focus_reset'; end if;
   k=entry->>'id';
   if k is null or length(k)>128 or length(k)=0 then raise exception 'invalid_focus'; end if;
   prior=g.focus_rows->k;
   r=case when action='delete' then 'null'::jsonb else entry end;
   if prior is distinct from r then
     if prior='null'::jsonb or previous is distinct from prior->>'version' or (prior is null and previous is not null)
       then raise exception 'focus_changed'; end if;
     if action='save' then
       if r ? 'segments' and (
         jsonb_typeof(r->'segments') <> 'array'
         or (select coalesce(sum((v->>1)::bigint-(v->>0)::bigint),0) from jsonb_array_elements(r->'segments') v) <> (r->>'duration')::bigint
         or exists (select 1 from (
           select (v->>0)::bigint a,(v->>1)::bigint b,lag((v->>1)::bigint) over(order by i) prev
           from jsonb_array_elements(r->'segments') with ordinality z(v,i)
         ) q where a is null or b is null or a>=b or a<prev or a<(r->>'started')::bigint or b>(r->>'ended')::bigint)
       ) then raise exception 'invalid_focus'; end if;
       if (r->>'version') is null or jsonb_typeof(r->'minutes') is distinct from 'array'
         or jsonb_array_length(r->'minutes')=0 or (r->>'duration')::bigint<60000
         or (r->>'ended')::bigint <= (r->>'started')::bigint
         or (select sum((m->>'minutes')::int) from jsonb_array_elements(r->'minutes') m) <> (r->>'duration')::bigint / 60000
         then raise exception 'invalid_focus'; end if;
       if (prior is null or prior->'segments' is distinct from r->'segments' or prior->'started' is distinct from r->'started' or prior->'ended' is distinct from r->'ended') and exists (
         select 1 from jsonb_each(g.focus_rows) e
         cross join lateral jsonb_array_elements(coalesce(e.value->'segments',jsonb_build_array(jsonb_build_array(e.value->'started',e.value->'ended')))) a
         cross join lateral jsonb_array_elements(coalesce(r->'segments',jsonb_build_array(jsonb_build_array(r->'started',r->'ended')))) b
         where e.key<>k and e.value<>'null'::jsonb and (a->>0)::bigint < (b->>1)::bigint and (a->>1)::bigint > (b->>0)::bigint
       ) then raise exception 'focus_overlap'; end if;
     end if;
     for delta in select m->>'day' d,sum(sign*(m->>'minutes')::int) amount from
       (select 1 sign,value m from jsonb_array_elements(r->'minutes')
        union all select -1,value from jsonb_array_elements(prior->'minutes')) t group by 1
     loop
       if delta.d !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'invalid_focus'; end if;
       n=coalesce((g.actual->>delta.d)::int,0)+delta.amount;
       if n<0 or n>1440 then raise exception 'focus_total'; end if;
       g.actual=jsonb_set(g.actual,array[delta.d],to_jsonb(n));
     end loop;
     g.focus_rows=jsonb_set(g.focus_rows,array[k],r);
     dirty=true;
   end if;
 elsif action is distinct from 'read' then raise exception 'invalid_action';
 end if;
 if dirty then
   g.focus_revision=g.focus_revision+1;
   update workbench_private.growth set actual=g.actual,focus_rows=g.focus_rows,focus_revision=g.focus_revision where owner_id=account;
 end if;
 return jsonb_build_object('records',g.focus_rows,'actual',g.actual,'epoch',g.focus_epoch,'revision',g.focus_revision);
end $$;
revoke all on function public.workbench_focus(uuid,text,integer,text,jsonb) from public,anon;
grant execute on function public.workbench_focus(uuid,text,integer,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
