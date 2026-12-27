import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handler } from '../../supabase/functions/workbench-verified-action/handler.mjs';
const uid = '12345678-1234-4321-9234-123456789abc';
function fixture({ legacy = false, other = false, conflict = false } = {}) {
  const writes = [];
  let consumed = false;
  const run = handler({
    url: 'https://unit.test',
    secret: 'unit-secret',
    anon: 'anon',
    request: async (url, opts) => {
      const path = url.pathname;
      if (path === '/auth/v1/user')
        return Response.json({
          id: uid,
          email: 'test@example.test',
          email_confirmed_at: 'confirmed',
        });
      if (path.endsWith('workspace_identity'))
        return Response.json([{ cloud_user_id: uid, legacy_approved: legacy }]);
      if (path.endsWith('recover')) return Response.json({});
      if (path.endsWith('verify')) {
        const body = JSON.parse(opts.body);
        if (consumed || body.token !== '654321') return Response.json({}, { status: 403 });
        consumed = true;
        return Response.json({ access_token: 'fresh', user: { id: other ? 'another' : uid } });
      }
      if (path.endsWith('logout')) return Response.json({});
      writes.push([path, opts.method, JSON.parse(opts.body)]);
      return new Response(null, { status: conflict ? 409 : 204 });
    },
  });
  async function post(body, auth = true) {
    const res = await run(
      new Request('https://unit.test', {
        method: 'POST',
        headers: auth ? { Authorization: 'Bearer test' } : {},
        body: JSON.stringify({
          action: 'clear',
          uid,
          revision: 3,
          step: 'execute',
          code: '654321',
          ...body,
        }),
      }),
    );
    return res.status === 204 ? { status: 204 } : { ...(await res.json()), status: res.status };
  }
  return { post, writes };
}
test('no mutation on missing auth, wrong owner, wrong code, action substitution or revision change', async () => {
  const { post, writes } = fixture();
  assert.equal((await post({}, false)).status, 401);
  assert.equal((await post({ uid: 'other' })).status, 403);
  const { ticket } = await post({ step: 'send' });
  for (const args of [
    { code: '000000' },
    { action: 'delete' },
    { revision: 8 },
    { ticket: { ...ticket, expires: 1 } },
  ])
    assert.equal((await post({ ticket, ...args })).status, 403);
  assert.deepEqual(writes, []);
  assert.equal((await post({ ticket })).status, 204);
  assert.deepEqual(writes, [
    ['/rest/v1/rpc/workbench_clear_verified', 'POST', { account: uid, expected_revision: 3 }],
  ]);
  assert.equal((await post({ ticket })).status, 403);
  assert.equal(writes.length, 1);
});
test('only verified account can be deleted; paired accounts protected', async () => {
  for (const flags of [{}, { legacy: true }, { other: true }]) {
    const { post, writes } = fixture(flags);
    const action = 'delete';
    const { ticket } = await post({ action, step: 'send' });
    await post({ action, ticket });
    assert.deepEqual(
      writes,
      flags.legacy || flags.other
        ? []
        : [['/auth/v1/admin/users/' + uid, 'DELETE', { should_soft_delete: false }]],
    );
  }
});
test('concurrent sync must not be reported as a successful clear', async () => {
  const { post } = fixture({ conflict: true });
  const { ticket } = await post({ step: 'send' });
  assert.equal((await post({ ticket })).status, 409);
});
