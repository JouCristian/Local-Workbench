const { PGlite } = require('@electric-sql/pglite');
const assert = require('node:assert/strict'),
  fs = require('node:fs');
const read = (name) => fs.readFileSync(__dirname + '/../migrations/' + name, 'utf8');
(async () => {
  const db = new PGlite(),
    uid = '11111111-1111-4111-8111-111111111111';
  await db.exec(`
create schema auth;create schema workbench_private;create role anon;create role authenticated;create role service_role;
create table auth.users(id uuid primary key);insert into auth.users values('${uid}');
create function auth.uid() returns uuid language sql as $$select '${uid}'::uuid$$;
create function workbench_private.authorized_local_workspace() returns uuid language sql as $$select auth.uid()$$;
create function workbench_private.password_authenticated() returns boolean language sql as 'select true';
create table workbench_workspace_snapshots(owner_id uuid primary key,local_user_id uuid,workspace jsonb,revision bigint,synced_at timestamptz,write_id uuid);
create table workbench_profiles(id uuid);insert into workbench_profiles values('${uid}');
create table workbench_push_devices(owner_id uuid);insert into workbench_push_devices values('${uid}');
create table workbench_private.link_approvals(local_user_id uuid,cloud_user_id uuid);
create schema cron;create table cron.job(jobid bigint,jobname text,schedule text);insert into cron.job values(1,'workbench-reminders','*/5 * * * *');
create function cron.alter_job(id bigint,schedule text) returns void language sql as $$update cron.job set schedule=$2 where jobid=$1$$;
`);
  await db.exec(
    read('20261203000000_workbench_unified_email_accounts.sql').match(
      /CREATE OR REPLACE FUNCTION public.workbench_publish_workspace\([\s\S]*?\$\$;/i,
    )[0],
  );
  await db.exec(
    read('20261217000000_workbench_planning.sql').replace(/select cron\.schedule[^\n]+/, ''),
  );
  await db.exec(read('20261224000000_point_reminders.sql'));
  await db.exec(read('20261225000000_series.sql'));
  const row = {
    title: '取快递',
    period: 'exact',
    date: '2026-12-24',
    start_time: '09:00',
    end_time: null,
    task_id: null,
    id: uid,
    updated_at: '2026-12-23T08:00:00.000Z',
  };
  const doc = (schedules) =>
    JSON.stringify({ tasks: [], projects: [], stages: [], events: [], schedules });
  const write = (rows) =>
    db.query('update workbench_workspace_snapshots set workspace=$1', [doc(rows)]);
  await db.query(
    'insert into workbench_workspace_snapshots values ($1,$1,$2,1,now(),gen_random_uuid())',
    [uid, doc([{ ...row, repeat_stop:'5',tint:'#ff4500',reminder: 'once' }])],
  );
  await write([row]);
  const items = async () =>
    (await db.query('select workbench_reminder_projection(auth.uid()) r')).rows[0].r.schedules;
  assert.equal((await items())[0].reminder, 'once');
  await write([]);
  await db.exec(
    "select workbench_bin('restore',array(select ticket from workbench_private.recycle))",
  );
  assert.equal((await items())[0].reminder, 'once');
  assert.equal((await items())[0].repeat_stop,'5');
  await write([{ ...row, reminder: null, end_time: '10:00' }]);
  assert.equal((await items())[0].reminder, null);
  console.log('PASS migration, legacy writes, projection, recycle and conversion');
  await db.close();
})().catch((e) => {
  console.error(e.message, e.where);
  process.exit(1);
});
