const site = 'https://workbench.zoujunyispace.cn';
const bytes = new TextEncoder();
export function handler({ url, anon, secret, request = fetch }) {
  return async (req) => {
    const headers = {
      'Access-Control-Allow-Origin': site,
      'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Cache-Control': 'no-store',
    };
    const fail = (status, code) => Response.json({ code }, { status, headers });
    if (req.headers.get('origin') && req.headers.get('origin') !== site) return fail(403, 'origin');
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'POST' || !url || !anon || !secret) return fail(405, 'unavailable');
    const auth = req.headers.get('authorization');
    if (!auth?.startsWith('Bearer ')) return fail(401, 'login');
    try {
      const { action, uid, code, ticket, step, revision } = await req.json();
      if (
        !['clear', 'delete'].includes(action) ||
        !['send', 'execute'].includes(step) ||
        !Number.isSafeInteger(revision) ||
        revision < 0 ||
        typeof uid !== 'string'
      )
        return fail(400, 'invalid');
      const call = (path, method, body, key = anon, authorization = auth) =>
        request(new URL(path, url), {
          method,
          headers: {
            apikey: key,
            Authorization: authorization,
            'Content-Type': 'application/json',
          },
          body: body ? JSON.stringify(body) : undefined,
        });
      const user = await call('/auth/v1/user', 'GET');
      if (!user.ok) return fail(401, 'login');
      const identity = await user.json();
      if (!identity.email_confirmed_at || !identity.email || identity.id !== uid)
        return fail(403, 'identity');
      const ownership = await call('/rest/v1/rpc/workbench_workspace_identity', 'POST', {});
      if (!ownership.ok) return fail(403, 'login');
      const rows = await ownership.json();
      if (rows.length !== 1 || rows[0].cloud_user_id !== uid) return fail(403, 'identity');
      if (action === 'delete' && rows[0].legacy_approved) return fail(409, 'legacy');
      const hmac = await crypto.subtle.importKey(
        'raw',
        bytes.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign', 'verify'],
      );
      const payload = (expires) =>
        bytes.encode(
          JSON.stringify(['workbench-action-v1', uid, identity.email, action, revision, expires]),
        );
      if (step === 'send') {
        const res = await call(
          '/auth/v1/recover',
          'POST',
          { email: identity.email },
          anon,
          'Bearer ' + anon,
        );
        if (!res.ok) return fail(res.status === 429 ? 429 : 503, 'send');
        const expires = Date.now() + 600000;
        const mac = await crypto.subtle.sign('HMAC', hmac, payload(expires));
        return Response.json(
          { ticket: { expires, signature: btoa(String.fromCharCode(...new Uint8Array(mac))) } },
          { headers },
        );
      }
      if (
        typeof code !== 'string' ||
        !/^\d{6}$/.test(code) ||
        !Number.isSafeInteger(ticket?.expires) ||
        ticket.expires < Date.now() ||
        typeof ticket.signature !== 'string' ||
        ticket.signature.length !== 44 ||
        !(await crypto.subtle.verify(
          'HMAC',
          hmac,
          Uint8Array.from(atob(ticket.signature), (c) => c.charCodeAt(0)),
          payload(ticket.expires),
        ))
      )
        return fail(403, 'expired');
      const proof = await call(
        '/auth/v1/verify',
        'POST',
        { email: identity.email, type: 'recovery', token: code },
        anon,
        'Bearer ' + anon,
      );
      if (!proof.ok) return fail(proof.status === 429 ? 429 : 403, 'code');
      const fresh = await proof.json();
      if (!fresh.access_token || fresh.user?.id !== uid) return fail(403, 'identity');
      await call(
        '/auth/v1/logout?scope=local',
        'POST',
        undefined,
        anon,
        'Bearer ' + fresh.access_token,
      ).catch(() => {});
      const result =
        action === 'delete'
          ? await call(
              '/auth/v1/admin/users/' + uid,
              'DELETE',
              { should_soft_delete: false },
              secret,
              'Bearer ' + secret,
            )
          : await call(
              '/rest/v1/rpc/workbench_clear_verified',
              'POST',
              { account: uid, expected_revision: revision },
              secret,
              'Bearer ' + secret,
            );
      if (!result.ok) return fail(409, 'conflict');
      return new Response(null, { status: 204, headers });
    } catch {
      return fail(503, 'unavailable');
    }
  };
}
