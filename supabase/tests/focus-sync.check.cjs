const { PGlite } = require('@electric-sql/pglite'),
  fs = require('fs'),
  assert = require('node:assert/strict');
(async () => {
  const db = new PGlite();
  const id = '11111111-1111-4111-8111-111111111111';
  await db.exec(
    "create schema workbench_private;create schema auth;create role anon;create role authenticated;create table public.workbench_workspace_snapshots(owner_id uuid);insert into public.workbench_workspace_snapshots values('" +
      id +
      "');create table workbench_private.growth(owner_id uuid primary key,actual jsonb default '{}',cleared boolean default false); create function auth.uid() returns uuid language sql as $$select '" +
      id +
      "'::uuid$$;",
  );
  await db.exec(
    fs.readFileSync(__dirname + '/../migrations/20261222000000_focus_sessions.sql', 'utf8'),
  );
  await db.exec(fs.readFileSync(__dirname+'/../migrations/20261223000000_sync_integrity.sql','utf8'))
  const call = async (a, r, p = null, e = 0) =>
    (
      await db.query('select public.workbench_focus($1,$2,$3,$4,$5) s', [
        id,
        a,
        e,
        p,
        JSON.stringify(r),
      ])
    ).rows[0].s;
  const d = '2026-12-01',
    t = '2026-12-02';
  let a = {
    id: 'a',
    version: '1',
    started: 1,
    ended: 120001,
    duration: 120000,
    segments: [[1, 120001]],
    minutes: [
      { day: d, minutes: 1 },
      { day: t, minutes: 1 },
    ],
  };
  await db.exec(
    "insert into workbench_private.growth(owner_id,actual,cleared) values('" +
      id +
      "',jsonb_build_object('2025-01-01',53),true)",
  );
  const ai=async (v=null,p=null)=> (await db.query("select public.workbench_assistant_sync($1,'history',$2,$3,0) s",[id,v,p&&JSON.stringify(p)])).rows[0].s
  const saved=await ai(null,{threads:[]})
  assert.equal((await ai(saved.version)).value,null)
  assert.deepEqual((await ai()).value,{threads:[]})
  await assert.rejects(ai(null,{threads:[]}),/assistant_changed/)
  assert.equal((await db.query("select public.workbench_focus_sync($1,'read',0,null,null,0) s",[id])).rows[0].s,null)
  let legacy = {
    id: 'old',
    version: 'legacy',
    started: 5000000,
    ended: 11840000,
    duration: 3180000,
    minutes: [{ day: '2025-01-01', minutes: 53 }],
  };
  assert.equal((await call('import', [legacy])).records.old.duration, 3180000);
  assert.equal((await call('import', [legacy])).actual['2025-01-01'], 53);
  const rev=(await call('read')).revision
  const patch=(await db.query("select public.workbench_focus_sync($1,'save',0,null,$2,$3) s",[id,JSON.stringify(a),rev])).rows[0].s
  assert.deepEqual(patch.patch,{a})
  assert.equal(patch.records,undefined)
  assert.equal(patch.actual[d],1)
  await assert.rejects(db.exec("update workbench_private.growth set actual='{}'"),/focus_changed/)
  assert.equal((await call('save', a)).actual[d], 1);
  await assert.rejects(call('save', { ...a, id: 'b' }), /focus_overlap/);
  await assert.rejects(call('save', { ...a, version: '2' }, '3'), /focus_changed/);
  let b = {
    ...a,
    version: '2',
    duration: 60000,
    ended: 60001,
    segments: [[1, 60001]],
    minutes: [{ day: d, minutes: 1 }],
  };
  assert.equal((await call('save', b, '1')).actual[t], 0);
  assert.equal((await call('delete', b, '2')).actual[d], 0);
  assert.equal((await call('import', [a])).records.a, null);
  await db.exec(
    "update workbench_private.growth set cleared=true,actual=jsonb_build_object('" + d + "',1)",
  );
  assert.equal((await call('import', [a])).epoch, 1);
  await db.exec("update workbench_private.growth set cleared=true,actual='{}'");
  assert.equal((await ai()).version,null)
  await assert.rejects(call('save', a), /focus_reset/);
  assert.deepEqual((await call('import', [a])).records, {});
  await assert.rejects(
    db.query('select public.workbench_focus(gen_random_uuid())'),
    /unauthorized/,
  );
  console.log('SQL PASS');
  await db.close();
})().catch((e) => {
  console.error(e.message, e.where);
  process.exit(1);
});
