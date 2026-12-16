// Yoink Worker: HTTP interactions (no Gateway, no privileged intents), sync API, queue consumer, cron.
import type { QueueMsg } from '../shared/types.ts';
import type { Env } from './env.ts';
import { handleInteraction } from './interactions.ts';
import { feedsFor } from './cadence.ts';
import { cronHousekeeping, deliver, dispatchPoll, handleSync, syncCommands } from './sync.ts';
import { verifyDiscordRequest } from './verify.ts';

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(req.url);

    if (req.method === 'POST' && pathname === '/interactions') {
      const body = await verifyDiscordRequest(req, env.DISCORD_PUBLIC_KEY);
      if (body === null) return new Response('Bad signature', { status: 401 });
      const interaction = JSON.parse(body);
      if (interaction.type === 1) ctx.waitUntil(syncCommands(env)); // endpoint verified: make sure commands exist
      return handleInteraction(interaction, env, ctx);
    }

    if (pathname.startsWith('/sync/')) return handleSync(req, env, pathname);

    // Public, cached telemetry for the web companion's live strip.
    if (req.method === 'GET' && pathname === '/public/telemetry.json') {
      const row = await env.DB.prepare(`SELECT body FROM snapshots WHERE name = 'telemetry.json'`).first<{ body: string }>();
      return new Response(row?.body ?? '{}', {
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' },
      });
    }

    return new Response('Yoink — Steam Deals, Twitch Drops & Patches', { status: pathname === '/' ? 200 : 404 });
  },

  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(Promise.all([dispatchPoll(env, feedsFor(event.scheduledTime)), cronHousekeeping(env), syncCommands(env)]));
  },

  async queue(batch: MessageBatch<QueueMsg>, env: Env): Promise<void> {
    await deliver(batch, env);
  },
} satisfies ExportedHandler<Env, QueueMsg>;
