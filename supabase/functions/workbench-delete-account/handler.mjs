const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const site =
  /^https:\/\/(workbench\.zoujunyispace\.cn|[a-z0-9-]+\.local-workbench-mobile\.pages\.dev)$/;

function recentlyUsedPassword(token, uid, now) {
  try {
    const part = token.split('.')[1];
    const claims = JSON.parse(atob(part.replaceAll('-', '+').replaceAll('_', '/')));
    const methods = claims.amr;
    return (
      claims.sub === uid &&
      uuid.test(claims.session_id ?? '') &&
      Array.isArray(methods) &&
      !methods.some(({ method }) => ['otp', 'recovery', 'invite', 'magiclink'].includes(method)) &&
      methods.some(
        ({ method, timestamp }) =>
          method === 'password' &&
          Number.isInteger(timestamp) &&
          timestamp >= now - 300 &&
          timestamp <= now + 10,
      )
    );
  } catch {
    return false;
  }
}

export function accountDeletionHandler({
  url,
  publicKey,
  serverKey,
  request = fetch,
  now = Date.now,
}) {
  return async (event) => {
    const origin = event.headers.get('Origin');
    if (origin && !site.test(origin)) return new Response(null, { status: 403 });
    const headers = {
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
    };
    if (origin) headers['Access-Control-Allow-Origin'] = origin;
    const reject = (status, code) => Response.json({ code }, { status, headers });
    if (event.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (event.method !== 'POST') return reject(405, 'method_not_allowed');
    if (!url || !publicKey || !serverKey) return reject(503, 'delete_unavailable');

    const access = event.headers.get('Authorization');
    if (!access?.startsWith('Bearer ') || access.length > 8192)
      return reject(401, 'login_required');
    try {
      const { confirm, expectedUid } = await event.json();
      if (confirm !== 'delete-cloud-account' || !uuid.test(expectedUid ?? '')) {
        return reject(400, 'confirmation_required');
      }
      const userHeaders = { apikey: publicKey, Authorization: access };
      const user = await request(new URL('/auth/v1/user', url), { headers: userHeaders });
      if (!user.ok) return reject(user.status >= 500 ? 503 : 401, 'login_required');
      const identity = await user.json();
      if (
        identity.id !== expectedUid ||
        !identity.email_confirmed_at ||
        !recentlyUsedPassword(access.slice(7), identity.id, Math.floor(now() / 1000))
      ) {
        return reject(403, 'password_reauthentication_required');
      }
      const ownership = await request(new URL('/rest/v1/rpc/workbench_workspace_identity', url), {
        method: 'POST',
        headers: { ...userHeaders, 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!ownership.ok) return reject(503, 'delete_unavailable');
      const rows = await ownership.json();
      if (!Array.isArray(rows) || rows.length !== 1 || rows[0].cloud_user_id !== identity.id) {
        return reject(403, 'workspace_unverified');
      }
      if (rows[0].legacy_approved) return reject(409, 'paired_account_requires_manual_review');
      const result = await request(new URL(`/auth/v1/admin/users/${identity.id}`, url), {
        method: 'DELETE',
        headers: {
          apikey: serverKey,
          Authorization: `Bearer ${serverKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ should_soft_delete: false }),
      });
      if (!result.ok) return reject(503, 'delete_unavailable');
      return new Response(null, { status: 204, headers });
    } catch (error) {
      return error instanceof SyntaxError
        ? reject(400, 'confirmation_required')
        : reject(503, 'delete_unavailable');
    }
  };
}
