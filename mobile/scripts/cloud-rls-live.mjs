import { createClient } from '@supabase/supabase-js';

const url = process.env.VITE_SUPABASE_URL;
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
class FixtureFailure extends Error {}
const need = (ready, message) => {
  if (!ready) throw new FixtureFailure(message);
};
const schema = 'workbench_profiles';

async function main() {
  need(
    /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url ?? '') &&
      /^sb_publishable_[A-Za-z0-9_-]+$/.test(key ?? ''),
    'An approved Supabase project and publishable key are required.',
  );
  const make = () =>
    createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  const a = make();
  const b = make();
  const accounts = [a, b];
  try {
    const [alice, bob] = await Promise.all(
      accounts.map(async (client, index) => {
        const letter = index === 0 ? 'A' : 'B';
        const email = process.env[`WORKBENCH_RLS_${letter}_EMAIL`];
        const password = process.env[`WORKBENCH_RLS_${letter}_PASSWORD`];
        need(email && password, 'Two verified disposable test accounts are required.');
        const signIn = await client.auth.signInWithPassword({ email, password });
        need(
          signIn.data.user?.email_confirmed_at && !signIn.error,
          `Fixture ${letter} failed to sign in as a verified user.`,
        );
        const read = await client
          .from(schema)
          .select('id, display_name')
          .eq('id', signIn.data.user.id)
          .single();
        need(
          !read.error && read.data.id === signIn.data.user.id,
          `Fixture ${letter} needs an initialized profile.`,
        );
        return read.data;
      }),
    );
    need(alice.id !== bob.id, 'The fixtures must have distinct auth identities.');
    for (const [client, own, other] of [
      [a, alice, bob],
      [b, bob, alice],
    ]) {
      const all = await client.from(schema).select('id');
      need(
        !all.error && all.data.length === 1 && all.data[0].id === own.id,
        'RLS exposed a profile outside the signed-in account.',
      );
      const update = await client
        .from(schema)
        .update({ display_name: other.display_name })
        .eq('id', other.id)
        .select('id');
      need(
        update.error?.code === '42501' || (!update.error && update.data.length === 0),
        'Cross-account profile update was permitted.',
      );
      const renameId = await client
        .from(schema)
        .update({ id: own.id })
        .eq('id', own.id)
        .select('id');
      need(renameId.error?.code === '42501', 'The private profile UID is writable.');
      const approval = await client.rpc('workbench_link_approval');
      need(
        !approval.error && approval.data.length === 0,
        'Run with fixtures that have no legacy approval.',
      );
    }
    const anonymous = await make().from(schema).select('id');
    need(anonymous.error?.code === '42501', 'Anonymous access is not denied.');
    const signedOut = await a.auth.signOut({ scope: 'local' });
    need(!signedOut.error, 'Failed to sign out the disposable fixture.');
    const after = await a.from(schema).select('id');
    need(after.error?.code === '42501', 'Private profiles remained accessible after sign-out.');
    console.log('PASS hosted Supabase Auth and RLS isolation for two verified fixtures');
  } finally {
    await Promise.allSettled(accounts.map((client) => client.auth.signOut({ scope: 'local' })));
  }
}

try {
  await main();
} catch (error) {
  console.error(
    error instanceof FixtureFailure ? error.message : 'Hosted authentication test failed.',
  );
  process.exitCode = 1;
}
