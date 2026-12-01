import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const a = '00000000-0000-4000-8000-000000000001';
const b = '00000000-0000-4000-8000-000000000002';
const unverified = '00000000-0000-4000-8000-000000000003';
const local = '00000000-0000-4000-8000-000000000010';

test('production Workbench SQL enforces PostgreSQL ACLs and RLS', async () => {
  const db = new PGlite();
  try {
    // Only Supabase Auth's role/JWT boundary is simulated; the migration and SQL policies are real.
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY, email_confirmed_at timestamptz);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated;
      CREATE TABLE public.site_fixture(value text);
      INSERT INTO public.site_fixture VALUES ('preserved');
    `);
    await db.query('INSERT INTO auth.users VALUES ($1, now()), ($2, now()), ($3, NULL)', [
      a,
      b,
      unverified,
    ]);
    await db.exec(
      await readFile(
        new URL('../migrations/20261201000000_workbench_accounts.sql', import.meta.url),
        'utf8',
      ),
    );

    async function as(role, id = '') {
      await db.exec(`RESET ROLE; SET ROLE ${role}`);
      await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [id]);
    }
    const rows = async (sql, params) => (await db.query(sql, params)).rows;
    const fails = (sql, params, code) => assert.rejects(db.query(sql, params), { code });
    const insert =
      'INSERT INTO public.workbench_profiles(id, account_name, display_name) VALUES($1,$2,$3)';

    await as('anon');
    await fails('SELECT * FROM public.workbench_profiles', [], '42501');
    await fails('SELECT * FROM public.workbench_link_approval()', [], '42501');
    await fails(
      'SELECT * FROM public.workbench_confirm_link($1,$2,$3)',
      [local, 'Alice', '尝试关联'],
      '42501',
    );

    await as('authenticated', unverified);
    await fails(insert, [unverified, 'Unverified', '未验证'], '42501');
    assert.deepEqual(await rows('SELECT id FROM public.workbench_profiles'), []);

    await as('authenticated', a);
    await fails(insert, [b, 'Imposter', '越权'], '42501');
    await fails(insert, [a, 'Admin', '保留名称'], '23514');
    await fails(insert, [a, 'JouCristian', '保留名称'], '23514');
    await fails(insert, [a, 'invalid name', '无效名称'], '23514');
    await db.query(insert, [a, '  Ａlice  ', '账户 A']);
    assert.deepEqual(await rows('SELECT id,account_name FROM public.workbench_profiles'), [
      { id: a, account_name: 'Alice' },
    ]);

    await as('authenticated', b);
    await fails(insert, [b, 'aLiCe', '账户 B'], '23505');
    await db.query(insert, [b, 'Bob', '账户 B']);
    assert.deepEqual(await rows('SELECT id FROM public.workbench_profiles'), [{ id: b }]);
    assert.deepEqual(
      await rows(
        "UPDATE public.workbench_profiles SET display_name='越权' WHERE id=$1 RETURNING id",
        [a],
      ),
      [],
    );
    assert.deepEqual(
      await rows(
        "UPDATE public.workbench_profiles SET display_name='自己的资料' WHERE id=$1 RETURNING id",
        [b],
      ),
      [{ id: b }],
    );
    await fails('UPDATE public.workbench_profiles SET id=$1 WHERE id=$2', [a, b], '42501');
    await fails(
      "UPDATE public.workbench_profiles SET account_name='Other' WHERE id=$1",
      [b],
      '42501',
    );
    await fails('DELETE FROM public.workbench_profiles WHERE id=$1', [b], '42501');
    await fails('SELECT * FROM workbench_private.link_approvals', [], '42501');
    await fails(
      'INSERT INTO workbench_private.link_approvals(cloud_user_id,local_user_id) VALUES($1,$2)',
      [b, local],
      '42501',
    );

    await db.exec('RESET ROLE');
    await db.query(
      'INSERT INTO workbench_private.link_approvals(cloud_user_id,local_user_id,reserved_account_name) VALUES($1,$2,$3)',
      [a, local, 'joucristian'],
    );
    await fails(
      'INSERT INTO workbench_private.link_approvals(cloud_user_id,local_user_id) VALUES($1,$2)',
      [b, local],
      '23505',
    );
    await db.query("UPDATE public.workbench_profiles SET account_name='JouCristian' WHERE id=$1", [
      a,
    ]);
    assert.deepEqual(await rows('SELECT value FROM public.site_fixture'), [{ value: 'preserved' }]);

    await as('authenticated', b);
    assert.deepEqual(await rows('SELECT * FROM public.workbench_link_approval()'), []);
    await fails(
      'SELECT * FROM public.workbench_confirm_link($1,$2,$3)',
      [local, 'Bob', '尝试关联'],
      '42501',
    );
    await as('authenticated', a);
    assert.deepEqual(await rows('SELECT * FROM public.workbench_link_approval()'), [
      { local_user_id: local, cloud_user_id: a },
    ]);
    assert.deepEqual(await rows('SELECT display_name FROM public.workbench_profiles'), [
      { display_name: '账户 A' },
    ]);
    await fails(
      'SELECT * FROM public.workbench_confirm_link($1,$2,$3)',
      [b, 'JouCristian', '错误 UUID'],
      '42501',
    );
    await fails(
      'SELECT * FROM public.workbench_confirm_link($1,$2,$3)',
      [local, 'Alice', '过时预览'],
      '42501',
    );
    assert.deepEqual(
      await rows('SELECT * FROM public.workbench_confirm_link($1,$2,$3)', [
        local,
        'JouCristian',
        '本地实际显示名称',
      ]),
      [{ local_user_id: local, cloud_user_id: a }],
    );
    assert.deepEqual(await rows('SELECT display_name FROM public.workbench_profiles'), [
      { display_name: '本地实际显示名称' },
    ]);

    await db.exec('RESET ROLE');
    await db.exec(
      await readFile(
        new URL('../migrations/20261202000000_workbench_sync.sql', import.meta.url),
        'utf8',
      ),
    );
    const document = { projects: [], stages: [], tasks: [], schedules: [], events: [] };
    const writeOne = '00000000-0000-4000-8000-000000000020';
    const writeTwo = '00000000-0000-4000-8000-000000000021';
    const bLocal = '00000000-0000-4000-8000-000000000011';
    const publish = 'SELECT revision FROM public.workbench_publish_workspace($1,$2,$3,$4)';
    const select = 'SELECT owner_id, workspace FROM public.workbench_workspace_snapshots';

    await as('anon');
    await fails(select, [], '42501');
    await fails(publish, [local, 0, writeOne, document], '42501');
    await as('authenticated', unverified);
    await fails(publish, [local, 0, writeOne, document], '42501');
    await as('authenticated', b);
    await fails(publish, [local, 0, writeOne, document], '42501');
    await as('authenticated', a);
    await fails(publish, [bLocal, 0, writeOne, document], '42501');
    await fails(publish, [local, 0, writeOne, { ...document, account: [] }], '23514');
    await fails('UPDATE public.workbench_workspace_snapshots SET revision=1', [], '42501');
    assert.equal(Number((await rows(publish, [local, 0, writeOne, document]))[0].revision), 1);
    assert.equal(Number((await rows(publish, [local, 0, writeOne, document]))[0].revision), 1);
    await fails(publish, [local, 0, writeTwo, document], '40001');
    const updated = { ...document, tasks: [{ id: 'fixture-task', title: 'fixture' }] };
    assert.equal(Number((await rows(publish, [local, 1, writeTwo, updated]))[0].revision), 2);
    await fails(publish, [local, 1, writeTwo, document], '40001');
    assert.deepEqual(await rows(select), [{ owner_id: a, workspace: updated }]);

    await db.exec('RESET ROLE');
    await db.query(
      'INSERT INTO workbench_private.link_approvals(cloud_user_id, local_user_id) VALUES ($1,$2)',
      [b, bLocal],
    );
    await as('authenticated', b);
    assert.deepEqual(await rows(select), []);
    assert.equal(Number((await rows(publish, [bLocal, 0, writeOne, document]))[0].revision), 1);
    assert.deepEqual(await rows(select), [{ owner_id: b, workspace: document }]);
    await db.exec('RESET ROLE');
    await db.query('DELETE FROM workbench_private.link_approvals WHERE cloud_user_id=$1', [a]);
    await as('authenticated', a);
    assert.deepEqual(await rows(select), []);
    await fails(publish, [local, 2, writeOne, document], '42501');
  } finally {
    await db.close();
  }
});
