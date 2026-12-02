import assert from 'node:assert/strict';
import test from 'node:test';
import { accountDeletionHandler } from '../functions/workbench-delete-account/handler.mjs';

const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const session = '00000000-0000-4000-8000-000000000003';
const now = 1_800_000_000;

function token(amr, sub = owner) {
  return `fixture.${Buffer.from(JSON.stringify({ sub, session_id: session, amr })).toString('base64url')}.signed`;
}

function request(access, expectedUid = owner, origin = 'https://workbench.zoujunyispace.cn') {
  return new Request('https://fixture.supabase.co/functions/v1/workbench-delete-account', {
    method: 'POST',
    headers: {
      Origin: origin,
      Authorization: `Bearer ${access}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ confirm: 'delete-cloud-account', expectedUid }),
  });
}

test('only a freshly reauthenticated and unpaired account may delete its own cloud identity', async () => {
  const recent = [{ method: 'password', timestamp: now - 5 }];
  const writes = [];
  let paired = false;
  let rejectedToken = false;
  const handler = accountDeletionHandler({
    url: 'https://fixture.supabase.co',
    publicKey: 'fixture-public',
    serverKey: 'fixture-server',
    now: () => now * 1000,
    request: async (url, options) => {
      if (url.pathname === '/auth/v1/user') {
        assert.equal(options.headers.apikey, 'fixture-public');
        if (rejectedToken) return Response.json({}, { status: 401 });
        return Response.json({ id: owner, email_confirmed_at: '2026-12-02T00:00:00Z' });
      }
      if (url.pathname === '/rest/v1/rpc/workbench_workspace_identity') {
        assert.equal(options.headers.apikey, 'fixture-public');
        return Response.json([{ cloud_user_id: owner, legacy_approved: paired }]);
      }
      writes.push({ path: url.pathname, ...options });
      return new Response(null, { status: 204 });
    },
  });

  assert.equal((await handler(request(token(recent), other))).status, 403);
  assert.equal((await handler(request(token(recent, other)))).status, 403);
  assert.equal((await handler(request(token([{ method: 'otp', timestamp: now }])))).status, 403);
  assert.equal(
    (await handler(request(token([{ method: 'password', timestamp: now - 301 }])))).status,
    403,
  );
  assert.equal(
    (await handler(request(token(recent), owner, 'https://untrusted.example'))).status,
    403,
  );
  rejectedToken = true;
  assert.equal((await handler(request(token(recent)))).status, 401);
  rejectedToken = false;
  paired = true;
  assert.equal((await handler(request(token(recent)))).status, 409);
  assert.equal(writes.length, 0);
  paired = false;

  assert.equal((await handler(request(token(recent)))).status, 204);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, `/auth/v1/admin/users/${owner}`);
  assert.equal(writes[0].method, 'DELETE');
  assert.equal(writes[0].headers.Authorization, 'Bearer fixture-server');
  assert.deepEqual(JSON.parse(writes[0].body), { should_soft_delete: false });
});
