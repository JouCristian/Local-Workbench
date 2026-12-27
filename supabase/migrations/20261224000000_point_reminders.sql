begin;
-- Patch the deployed routines in place, retaining their access controls and ownership checks.
do $patch$
declare body text; original text;
begin
 original=pg_get_functiondef('workbench_private.track_workspace()'::regprocedure);
 body=replace(original,$a$'leave_minutes','alerts']$a$,$a$'leave_minutes','alerts','reminder','snoozed']$a$);
 if body=original then raise exception 'Unexpected workspace trigger';end if;
 execute body;
 original=pg_get_functiondef('public.workbench_reminder_projection(uuid)'::regprocedure);
 body=replace(original,$a$'leave_minutes',x->'leave_minutes'$a$,$a$'leave_minutes',x->'leave_minutes','reminder',x->'reminder','updated_at',x->'updated_at'$a$);
 if body=original then raise exception 'Unexpected notification projection';end if;
 execute body;
 original=pg_get_functiondef('public.workbench_bin(text,uuid[])'::regprocedure);
 body=replace(original,$a$r.bucket='schedules' and p->>'date'$a$,$a$r.bucket='schedules' and ((p->>'reminder' is null and item->>'reminder' is null) or (p->>'reminder' is not null and item->>'reminder' is not null and lower(p->>'title')=lower(item->>'title'))) and p->>'date'$a$);
 if body=original then raise exception 'Unexpected recycle function';end if;
 body=replace(body,$a$'bucket',bucket,'title'$a$,$a$'bucket',bucket,'reminder',payload->'reminder','title'$a$);
 execute body;
end $patch$;
do $timing$
declare jid bigint;
begin
 select jobid into strict jid from cron.job where jobname='workbench-reminders';
 perform cron.alter_job(jid,schedule:='* * * * *');
end $timing$;
notify pgrst,'reload schema';
commit;
