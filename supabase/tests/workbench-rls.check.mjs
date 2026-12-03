import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const a = '00000000-0000-4000-8000-000000000001';
const b = '00000000-0000-4000-8000-000000000002';
const unverified = '00000000-0000-4000-8000-000000000003';
const newcomer = '00000000-0000-4000-8000-000000000004';
const incomplete = '00000000-0000-4000-8000-000000000005';
const local = '00000000-0000-4000-8000-000000000010';

test('production Workbench SQL enforces PostgreSQL ACLs, AMR session limits, and progressive unified-account migration', async () => {
  const db = new PGlite();
  try {
    // Simulate Supabase PostgREST role & JWT claims GUC variables while running real SQL migrations.
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE supabase_auth_admin;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY, email_confirmed_at timestamptz);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT coalesce(
          nullif(current_setting('request.jwt.claim.sub', true), ''),
          (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
        )::uuid
      $$;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated;
      CREATE TABLE public.site_fixture(value text);
      INSERT INTO public.site_fixture VALUES ('preserved');
    `);
    await db.query(
      'INSERT INTO auth.users VALUES ($1, now()), ($2, now()), ($3, NULL), ($4, now()), ($5, now())',
      [a, b, unverified, newcomer, incomplete],
    );
    await db.exec(
      await readFile(
        new URL('../migrations/20261201000000_workbench_accounts.sql', import.meta.url),
        'utf8',
      ),
    );
    await db.exec(
      await readFile(
        new URL('../migrations/20261202000000_workbench_sync.sql', import.meta.url),
        'utf8',
      ),
    );

    async function as(role, id = '', amr = role === 'authenticated' && id ? ['password'] : []) {
      await db.exec(`RESET ROLE; SET ROLE ${role}`);
      const claims = id
        ? JSON.stringify({
            sub: id,
            role,
            amr: amr.map((method) => ({ method, timestamp: 1764611400 })),
          })
        : '';
      await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [id]);
      await db.query("SELECT set_config('request.jwt.claims', $1, false)", [claims]);
    }
    const rows = async (sql, params) => (await db.query(sql, params)).rows;
    const fails = (sql, params, code) => assert.rejects(db.query(sql, params), { code });
    const insertLegacy =
      'INSERT INTO public.workbench_profiles(id, account_name, display_name) VALUES($1,$2,$3)';

    // Seed pre-existing production state (JouCristian paired workspace at revision 2 + second account Bob)
    await as('authenticated', a);
    await db.query(insertLegacy, [a, '  Ａlice  ', '旧版显示名称']);
    await as('authenticated', b);
    await db.query(insertLegacy, [b, 'Bob', '账户 B']);

    await db.exec('RESET ROLE');
    await db.query(
      'INSERT INTO workbench_private.link_approvals(cloud_user_id,local_user_id,reserved_account_name) VALUES($1,$2,$3)',
      [a, local, 'joucristian'],
    );
    await db.query("UPDATE public.workbench_profiles SET account_name='JouCristian' WHERE id=$1", [
      a,
    ]);

    const document = { projects: [], stages: [], tasks: [], schedules: [], events: [] };
    const writeOne = '00000000-0000-4000-8000-000000000020';
    const writeTwo = '00000000-0000-4000-8000-000000000021';
    const writeThree = '00000000-0000-4000-8000-000000000022';
    const writeNewcomer = '00000000-0000-4000-8000-000000000030';
    const publish = 'SELECT revision FROM public.workbench_publish_workspace($1,$2,$3,$4)';
    const select =
      'SELECT owner_id, local_user_id, revision, workspace FROM public.workbench_workspace_snapshots';

    await as('authenticated', a);
    assert.equal(Number((await rows(publish, [local, 0, writeOne, document]))[0].revision), 1);
    const jcExistingWorkspace = {
      ...document,
      tasks: [{ id: 'jc-task-1', title: 'JouCristian 原有任务' }],
    };
    assert.equal(
      Number((await rows(publish, [local, 1, writeTwo, jcExistingWorkspace]))[0].revision),
      2,
    );

    // Apply the incremental unified-account migration over existing data.
    await db.exec('RESET ROLE');
    await db.exec(
      await readFile(
        new URL(
          '../migrations/20261203000000_workbench_unified_email_accounts.sql',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    assert.deepEqual(await rows('SELECT value FROM public.site_fixture'), [{ value: 'preserved' }]);

    await db.exec(
      await readFile(
        new URL('../migrations/20261203000001_workbench_signup_allowlist.sql', import.meta.url),
        'utf8',
      ),
    );
    await db.exec(
      await readFile(
        new URL('../migrations/20261203000002_workbench_profile_avatars.sql', import.meta.url),
        'utf8',
      ),
    );
    const signupHook = 'SELECT workbench_private.restrict_workbench_signup($1::jsonb) AS decision';
    const signup = (email) => [JSON.stringify({ user: { email } })];
    const denied = { error: { http_code: 403, message: 'workbench_signup_restricted' } };
    const testEmail = 'fixture.123@qq.com';

    await as('supabase_auth_admin');
    assert.deepEqual((await rows(signupHook, signup(testEmail)))[0].decision, denied);
    await fails('SELECT * FROM workbench_private.signup_email_allowlist', [], '42501');
    await db.exec('RESET ROLE');
    await db.query('INSERT INTO workbench_private.signup_email_allowlist VALUES ($1)', [
      createHash('sha256').update(testEmail).digest('hex'),
    ]);
    await as('supabase_auth_admin');
    assert.deepEqual((await rows(signupHook, signup(' Fixture.123@QQ.COM ')))[0].decision, {});
    for (const email of [
      'fixture.124@qq.com',
      'fixture.123+tag@qq.com',
      'fixture.123@example.test',
      null,
    ]) {
      assert.deepEqual((await rows(signupHook, signup(email)))[0].decision, denied);
    }
    await as('authenticated', a);
    await fails(signupHook, signup(testEmail), '42501');
    await fails('SELECT * FROM workbench_private.signup_email_allowlist', [], '42501');
    await as('anon');
    await fails(signupHook, signup(testEmail), '42501');

    // 1. Anonymous & unverified callers remain completely blocked.
    await as('anon');
    await fails('SELECT * FROM public.workbench_profiles', [], '42501');
    await fails('SELECT public.workbench_check_account_name($1)', ['CandidateName'], '42501');
    await fails('SELECT * FROM public.workbench_workspace_identity()', [], '42501');
    await fails(select, [], '42501');
    await fails(publish, [local, 2, writeThree, document], '42501');

    await as('authenticated', unverified, ['password']);
    await fails('SELECT public.workbench_check_account_name($1)', ['CandidateName'], '42501');
    await fails('SELECT * FROM public.workbench_workspace_identity()', [], '42501');
    await fails(
      'INSERT INTO public.workbench_profiles(id, account_name) VALUES($1,$2)',
      [unverified, 'Unverified'],
      '42501',
    );
    assert.deepEqual(await rows('SELECT id FROM public.workbench_profiles'), []);
    await fails(publish, [unverified, 0, writeNewcomer, document], '42501');

    // 2. OTP (signup / magiclink), recovery, invite, and missing-AMR sessions CANNOT read profiles,
    //    read workspace snapshots, or publish workspace sync data even if calling PostgREST directly!
    for (const restrictedAmr of [['otp'], ['recovery'], ['invite'], ['magiclink'], []]) {
      await as('authenticated', a, restrictedAmr);
      assert.deepEqual(await rows('SELECT id FROM public.workbench_profiles'), []);
      assert.deepEqual(await rows(select), []);
      await fails(
        "UPDATE public.workbench_profiles SET account_name='HijackedName' WHERE id=$1",
        [a],
        '42501',
      ).catch(async () => {
        // RLS USING filters invisible rows to 0 updated rows; verify nothing changed.
        await as('authenticated', a, ['password']);
        assert.deepEqual(await rows('SELECT account_name FROM public.workbench_profiles'), [
          { account_name: 'JouCristian' },
        ]);
        await as('authenticated', a, restrictedAmr);
      });
      await fails('SELECT * FROM public.workbench_workspace_identity()', [], '42501');
      await fails(publish, [local, 2, writeThree, document], '42501');

      await as('authenticated', newcomer, restrictedAmr);
      await fails(
        'INSERT INTO public.workbench_profiles(id, account_name) VALUES($1,$2)',
        [newcomer, 'BypassOtpOnly'],
        '42501',
      );
      await fails(publish, [newcomer, 0, writeNewcomer, document], '42501');
    }

    // 3. Verified signup OTP session CAN pre-validate account_name availability & rules, without leaking data.
    await as('authenticated', newcomer, ['otp']);
    await fails('SELECT public.workbench_check_account_name($1)', ['Admin'], '23514');
    await fails('SELECT public.workbench_check_account_name($1)', ['JouCristian'], '23514');
    await fails('SELECT public.workbench_check_account_name($1)', ['bad space'], '23514');
    await fails('SELECT public.workbench_check_account_name($1)', ['bOb'], '23505');
    assert.deepEqual(
      await rows('SELECT public.workbench_check_account_name($1) AS name', ['  Ｎewcomer_01  ']),
      [{ name: 'Newcomer_01' }],
    );

    // 4. Incomplete account (logged in with password, no profile yet) cannot publish or read snapshots.
    await as('authenticated', incomplete, ['password']);
    assert.deepEqual(await rows('SELECT * FROM public.workbench_workspace_identity()'), []);
    assert.deepEqual(await rows(select), []);
    await fails(publish, [incomplete, 0, writeNewcomer, document], '42501');

    // 5. New account completes registration with password session -> single account_name (display_name
    //    auto-synced for legacy PWA compatibility) -> auto-gains its own cloud_uid workspace & sync rights!
    await as('authenticated', newcomer, ['password']);
    await fails(
      'INSERT INTO public.workbench_profiles(id, account_name) VALUES($1,$2)',
      [newcomer, 'joucristian'],
      '23514',
    );
    await fails(
      'INSERT INTO public.workbench_profiles(id, account_name) VALUES($1,$2)',
      [newcomer, 'BOB'],
      '23505',
    );
    await db.query('INSERT INTO public.workbench_profiles(id, account_name) VALUES($1,$2)', [
      newcomer,
      '  Ｎewcomer_01  ',
    ]);
    assert.deepEqual(
      await rows('SELECT id, account_name, display_name FROM public.workbench_profiles'),
      [{ id: newcomer, account_name: 'Newcomer_01', display_name: 'Newcomer_01' }],
    );
    assert.deepEqual(await rows('SELECT * FROM public.workbench_workspace_identity()'), [
      {
        cloud_user_id: newcomer,
        local_user_id: newcomer,
        account_name: 'Newcomer_01',
        legacy_approved: false,
      },
    ]);
    // Newcomer cannot claim JouCristian's legacy workspace or Bob's UID.
    await fails(publish, [local, 0, writeNewcomer, document], '42501');
    await fails(publish, [b, 0, writeNewcomer, document], '42501');
    // Newcomer can publish and read its own workspace (source_id === newcomer).
    const newcomerDoc = { ...document, tasks: [{ id: 'new-task', title: '新用户任务' }] };
    assert.equal(
      Number((await rows(publish, [newcomer, 0, writeNewcomer, newcomerDoc]))[0].revision),
      1,
    );
    assert.deepEqual(await rows(select), [
      { owner_id: newcomer, local_user_id: newcomer, revision: 1, workspace: newcomerDoc },
    ]);

    // 6. Renaming account_name updates display_name compatibly without altering UID or workspace ownership.
    await fails(
      "UPDATE public.workbench_profiles SET account_name='bob' WHERE id=$1",
      [newcomer],
      '23505',
    );
    await fails(
      "UPDATE public.workbench_profiles SET account_name='support' WHERE id=$1",
      [newcomer],
      '23514',
    );
    await fails('UPDATE public.workbench_profiles SET id=$1 WHERE id=$2', [a, newcomer], '42501');
    await db.query(
      "UPDATE public.workbench_profiles SET account_name='NewcomerRenamed' WHERE id=$1",
      [newcomer],
    );
    assert.deepEqual(
      await rows('SELECT id, account_name, display_name FROM public.workbench_profiles'),
      [{ id: newcomer, account_name: 'NewcomerRenamed', display_name: 'NewcomerRenamed' }],
    );
    assert.deepEqual(await rows('SELECT * FROM public.workbench_workspace_identity()'), [
      {
        cloud_user_id: newcomer,
        local_user_id: newcomer,
        account_name: 'NewcomerRenamed',
        legacy_approved: false,
      },
    ]);
    assert.deepEqual(await rows(select), [
      { owner_id: newcomer, local_user_id: newcomer, revision: 1, workspace: newcomerDoc },
    ]);

    // 7. JouCristian preserves existing cloud_uid <-> local_uid pair, cannot see Newcomer's data,
    //    cannot accidentally publish from cloud_uid, and continues seamlessly from revision 2 -> 3!
    await as('authenticated', a, ['password']);
    assert.deepEqual(
      await rows('SELECT id, account_name, display_name FROM public.workbench_profiles'),
      [{ id: a, account_name: 'JouCristian', display_name: 'JouCristian' }],
    );
    assert.deepEqual(await rows('SELECT * FROM public.workbench_workspace_identity()'), [
      {
        cloud_user_id: a,
        local_user_id: local,
        account_name: 'JouCristian',
        legacy_approved: true,
      },
    ]);
    assert.deepEqual(await rows(select), [
      { owner_id: a, local_user_id: local, revision: 2, workspace: jcExistingWorkspace },
    ]);
    // JouCristian cannot publish using cloud_uid instead of its approved legacy local_user_id.
    await fails(publish, [a, 0, writeThree, document], '42501');
    // Stale revision 1 or empty overwrite at revision 0 is rejected by version conflict protection.
    await fails(publish, [local, 0, writeThree, document], '40001');
    await fails(publish, [local, 1, writeThree, document], '40001');
    const jcNextWorkspace = {
      ...document,
      tasks: [
        { id: 'jc-task-1', title: 'JouCristian 原有任务' },
        { id: 'jc-task-2', title: '升级后新增任务' },
      ],
    };
    assert.equal(
      Number((await rows(publish, [local, 2, writeThree, jcNextWorkspace]))[0].revision),
      3,
    );
    assert.deepEqual(await rows(select), [
      { owner_id: a, local_user_id: local, revision: 3, workspace: jcNextWorkspace },
    ]);

    // 8. Second existing account Bob cannot read JouCristian or Newcomer, and auto-owns Bob's UID workspace.
    await as('authenticated', b, ['password']);
    assert.deepEqual(await rows(select), []);
    assert.deepEqual(await rows('SELECT * FROM public.workbench_workspace_identity()'), [
      { cloud_user_id: b, local_user_id: b, account_name: 'Bob', legacy_approved: false },
    ]);

    const avatars = 'SELECT owner_id, image FROM public.workbench_profile_avatars';
    const upsertAvatar =
      'INSERT INTO public.workbench_profile_avatars(owner_id,image) VALUES($1,$2) ON CONFLICT (owner_id) DO UPDATE SET image=excluded.image';
    const image = 'data:image/png;base64,AA==';
    await fails(upsertAvatar, [newcomer, image], '42501');
    await as('authenticated', newcomer, ['otp']);
    assert.deepEqual(await rows(avatars), []);
    await fails(upsertAvatar, [newcomer, image], '42501');
    await as('authenticated', newcomer, ['password']);
    await fails(upsertAvatar, [newcomer, 'data:image/svg+xml;base64,AA=='], '23514');
    await db.query(upsertAvatar, [newcomer, image]);
    assert.deepEqual(await rows(avatars), [{ owner_id: newcomer, image }]);
    await db.query(upsertAvatar, [newcomer, null]);
    assert.deepEqual(await rows(avatars), [{ owner_id: newcomer, image: null }]);
    await as('authenticated', b, ['password']);
    assert.deepEqual(await rows(avatars), []);
    await as('anon');
    await fails(avatars, [], '42501');

    // Hard deletion of a fixture Auth identity clears only its cloud profile and snapshot.
    await db.exec('RESET ROLE');
    await db.query('DELETE FROM auth.users WHERE id=$1', [newcomer]);
    assert.deepEqual(await rows(avatars), []);
    assert.deepEqual(await rows('SELECT id FROM public.workbench_profiles ORDER BY id'), [
      { id: a },
      { id: b },
    ]);
    await as('authenticated', newcomer);
    assert.deepEqual(await rows(select), []);
    await fails(publish, [newcomer, 0, writeNewcomer, document], '42501');
    await as('authenticated', a);
    assert.deepEqual(await rows(select), [
      { owner_id: a, local_user_id: local, revision: 3, workspace: jcNextWorkspace },
    ]);

    // 9. If an administrator revokes a legacy link_approval that already owns a non-matching local_user_id
    //    snapshot, that account is paused from both reading the legacy snapshot and creating a replacement one.
    await db.exec('RESET ROLE');
    await db.query('DELETE FROM workbench_private.link_approvals WHERE cloud_user_id=$1', [a]);
    await as('authenticated', a, ['password']);
    assert.deepEqual(await rows(select), []);
    await fails('SELECT * FROM public.workbench_workspace_identity()', [], '42501');
    await fails(publish, [local, 3, writeOne, document], '42501');
    await fails(publish, [a, 0, writeOne, document], '42501');
  } finally {
    await db.close();
  }
});
