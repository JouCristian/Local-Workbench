begin;
do $m$
declare src text; patched text;
begin
src=pg_get_functiondef('workbench_private.track_workspace()'::regprocedure);
patched=replace(src,$x$'urgency','estimated_minutes']$x$,$x$'urgency','estimated_minutes','tint']$x$);
if src=patched then raise exception 'Unexpected task fields'; end if;
src=replace(patched,$x$'reminder','snoozed']$x$,$x$'reminder','snoozed','repeat_stop','tint','series_id']$x$);
if src=patched then raise exception 'Unexpected schedule fields'; end if;
execute src;
src=pg_get_functiondef('public.workbench_reminder_projection(uuid)'::regprocedure);
patched=replace(src,$x$'reminder',x->'reminder','updated_at'$x$,$x$'reminder',x->'reminder','repeat_stop',x->'repeat_stop','updated_at'$x$);
if src=patched then raise exception 'Unexpected projection'; end if;
execute patched;
end $m$;
notify pgrst,'reload schema';
commit;
