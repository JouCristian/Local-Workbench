import { accountDeletionHandler } from './handler.mjs';

Deno.serve(
  accountDeletionHandler({
    url: Deno.env.get('SUPABASE_URL'),
    publicKey: Deno.env.get('SUPABASE_ANON_KEY'),
    serverKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
  }),
);
