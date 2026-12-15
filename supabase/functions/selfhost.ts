// Self-hosted entry (Docker on our own server) for the same `integrations` function Supabase runs.
// The logic is ../_shared, unchanged; only the runtime glue differs from integrations/index.ts:
//   - SUPABASE_URL / SUPABASE_ANON_KEY are not injected for us, so .env provides them,
//   - FUNCTIONS_URL is this server's public address (OAuth redirects, webhooks, MCP links),
//   - background work simply keeps running in this long-lived process (no EdgeRuntime.waitUntil).
import { handle, environment } from './_shared/router.js';

const env = environment((name: string) => Deno.env.get(name), {
  waitUntil: (p: Promise<unknown>) => { p.catch((e) => console.error(e)); },
});
for (const name of ['SUPABASE_URL', 'FUNCTIONS_URL', 'SB_SECRET_KEY', 'STATE_SECRET', 'HOOK_SECRET']) {
  if (!Deno.env.get(name)) console.error(`환경변수 ${name}이(가) 비어 있어요.`);
}

const port = Number(Deno.env.get('PORT') || 8000);
Deno.serve({ hostname: '0.0.0.0', port }, async (req: Request) => {
  if (new URL(req.url).pathname === '/health') return new Response('ok');
  return handle(req, env);
});
