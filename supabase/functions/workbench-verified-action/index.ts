import { handler } from './handler.mjs';
Deno.serve(
  handler({
    url: Deno.env.get('SUPABASE_URL'),
    anon: Deno.env.get('SUPABASE_ANON_KEY'),
    secret: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
  }),
);
