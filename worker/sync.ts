// GitHub Actions ⇄ Worker: tracked-app export, D1 snapshot upload, alert hash-diff + fan-out.
// Queue consumer and cron live here too: everything that posts to Discord outside an interaction.
import { message, text } from '../shared/components.ts';
import { hashOf } from '../shared/hash.ts';
import type { Alert, Feed, HubGame, LibraryMsg, PostMsg, QueueMsg, TrackedApp } from '../shared/types.ts';
import { COMMANDS } from './commands.ts';
import { gameInserts } from './sql.ts';
import { discord } from './discord.ts';
import type { Env } from './env.ts';
import { safeEqual } from './verify.ts';

const SNAPSHOTS = new Set(['deals.json', 'drops.json', 'freebies.json', 'telemetry.json']);
const MAX_ALERTS = 50;
const MAX_USER_PINGS = 20;

// Which tracked sources make a user care about each feed.
const SOURCES: Record<Exclude<Feed, 'freebies'>, string> = {
  deals: `'wishlist', 'manual'`,
  drops: `'owned', 'wishlist', 'manual'`,
  patches: `'owned', 'manual'`,
};

export async function handleSync(req: Request, env: Env, path: string): Promise<Response> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  if (!safeEqual(token, env.WORKER_SYNC_SECRET)) return new Response('Unauthorized', { status: 401 });

  if (req.method === 'GET' && path === '/sync/tracked') {
    const [apps, regions, linked, hub] = await env.DB.batch([
      env.DB.prepare(
        `SELECT t.app_id, a.name,
                MAX(t.source IN ('wishlist', 'manual')) AS deal,
                MAX(t.source IN ('owned', 'manual')) AS patch,
                COUNT(DISTINCT t.discord_id) AS users
         FROM user_tracked_games t JOIN tracked_apps a USING (app_id)
         GROUP BY t.app_id`,
      ),
      env.DB.prepare(`SELECT DISTINCT g.region FROM guilds g JOIN guild_subscriptions s USING (guild_id) WHERE s.feed = 'deals'`),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM users WHERE steam_id64 IS NOT NULL`),
      env.DB.prepare(`SELECT game_key, app_id, name, followers FROM hub_channels`),
    ]);
    return Response.json({
      apps: apps.results as unknown as TrackedApp[],
      regions: (regions.results as { region: string }[]).map((r) => r.region),
      linkedUsers: (linked.results[0] as { n: number } | undefined)?.n ?? 0,
      hub: hub.results as unknown as HubGame[],
      hubUseLegacyEmbeds: env.HUB_USE_LEGACY_EMBEDS === 'true',
    });
  }

  const snapshot = path.match(/^\/sync\/snapshot\/([\w.]+)$/)?.[1];
  if (req.method === 'PUT' && snapshot && SNAPSHOTS.has(snapshot)) {
    const body = await req.text();
    if (body.length > 1_900_000) return new Response('Snapshot too large for one D1 row (2 MB)', { status: 413 });
    await env.DB.prepare(
      `INSERT INTO snapshots (name, body, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (name) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
    ).bind(snapshot, body, Math.floor(Date.now() / 1000)).run();
    return Response.json({ ok: true });
  }

  if (req.method === 'POST' && path === '/sync/alerts') {
    const { alerts } = await req.json<{ alerts: Alert[] }>();
    if (!Array.isArray(alerts) || alerts.length > MAX_ALERTS) return new Response(`Send 1-${MAX_ALERTS} alerts`, { status: 400 });
    return Response.json(await fanOut(env, alerts));
  }
  return new Response('Not found', { status: 404 });
}

/** Hash-diff, then route each changed alert to subscribed channels. Two D1 batches total. */
export async function fanOut(env: Env, alerts: Alert[]) {
  const keys = alerts.map((a) => a.key);
  const stored = new Map<string, string>();
  const lookups = [];
  for (let i = 0; i < keys.length; i += 90) {
    const chunk = keys.slice(i, i + 90);
    lookups.push(env.DB.prepare(`SELECT key, hash FROM alert_state_hashes WHERE key IN (${chunk.map(() => '?').join(',')})`).bind(...chunk));
  }
  const gameKeys = [...new Set(alerts.flatMap((a) => (a.gameKey ? [a.gameKey] : [])))];
  if (gameKeys.length) {
    lookups.push(env.DB.prepare(`SELECT game_key AS key, channel_id AS hash FROM hub_channels WHERE game_key IN (${gameKeys.map(() => '?').join(',')})`).bind(...gameKeys));
  }
  const looked = await env.DB.batch<{ key: string; hash: string }>(lookups);
  const hubs = new Map((gameKeys.length ? looked.pop()!.results : []).map((r) => [r.key, r.hash]));
  for (const r of looked) for (const row of r.results) stored.set(row.key, row.hash);

  const changed = alerts.filter((a) => stored.get(a.key) !== a.hash);
  if (!changed.length) return { received: alerts.length, changed: 0, queued: 0 };

  const ts = Math.floor(Date.now() / 1000);
  const writes = changed.map((a) =>
    env.DB.prepare(
      `INSERT INTO alert_state_hashes (key, hash, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET hash = excluded.hash, updated_at = excluded.updated_at`,
    ).bind(a.key, a.hash, ts),
  );
  const routed = changed.filter((a) => !a.hubOnly);
  const routes = routed.map((a) => routeQuery(env, a));
  const results = await env.DB.batch<{ channel_id: string; channel_type: number; role_id: string | null; users: string | null }>([...writes, ...routes]);

  const posts: PostMsg[] = [];
  changed.forEach((a) => {
    const i = routed.indexOf(a);
    for (const r of i < 0 ? [] : results[writes.length + i].results) {
      const users = a.feed === 'deals' ? (r.users?.split(',') ?? []).slice(0, MAX_USER_PINGS) : [];
      posts.push({
        channelId: r.channel_id,
        forum: r.channel_type === 15,
        thread: a.thread ?? a.key,
        message: withMentions(a, users, r.role_id),
      });
    }
    if (a.hub && env.HUB_CHANNEL_ID) posts.push({ channelId: env.HUB_CHANNEL_ID, crosspost: true, message: a.message });
    // Game hub: posted once, crossposted; Discord delivers it to every following server.
    const hub = a.gameKey && hubs.get(a.gameKey);
    if (hub) {
      const [first, ...more] = a.hubParts?.length ? a.hubParts : [a.message];
      posts.push({ channelId: hub, crosspost: true, message: first, ...(more.length ? { more } : {}) });
    }
  });
  for (let i = 0; i < posts.length; i += 100) await env.ALERTS.sendBatch(posts.slice(i, i + 100).map((body) => ({ body })));
  return { received: alerts.length, changed: changed.length, queued: posts.length };
}

function routeQuery(env: Env, a: Alert): D1PreparedStatement {
  if (a.feed === 'freebies' || a.appId === undefined) {
    return env.DB.prepare(`SELECT channel_id, channel_type, role_id, NULL AS users FROM guild_subscriptions WHERE feed = ?`).bind(a.feed);
  }
  // Guilds where someone who tracks this app has used Yoink. Deals also match the server's price region.
  // Guilds that Follow this game's hub channel already get it from there.
  return env.DB.prepare(
    `SELECT s.channel_id, s.channel_type, s.role_id, group_concat(DISTINCT t.discord_id) AS users
     FROM guild_subscriptions s
     JOIN guilds g ON g.guild_id = s.guild_id
     JOIN user_guilds ug ON ug.guild_id = s.guild_id
     JOIN user_tracked_games t ON t.discord_id = ug.discord_id
     WHERE s.feed = ?1 AND t.app_id = ?2 AND t.source IN (${SOURCES[a.feed]}) AND (?3 IS NULL OR g.region = ?3)
       AND s.guild_id NOT IN (SELECT guild_id FROM game_follows WHERE game_key = ?4)
     GROUP BY s.channel_id`,
  ).bind(a.feed, a.appId, a.feed === 'deals' ? a.region ?? null : null, a.gameKey ?? null);
}

/** Pings go in a text line above the card; only the named users/role may be pinged. */
function withMentions(a: Alert, users: string[], role: string | null) {
  if (!users.length && !role) return a.message;
  const line = [role ? `<@&${role}>` : '', ...users.map((u) => `<@${u}>`)].filter(Boolean).join(' ');
  return {
    ...a.message,
    components: [text(line), ...a.message.components],
    allowed_mentions: { users, roles: role ? [role] : [] },
  };
}

// ---------- queue consumer ----------

export async function deliver(batch: MessageBatch<QueueMsg>, env: Env): Promise<void> {
  for (const m of batch.messages) {
    if (m.body.kind === 'library') {
      // A user who unlinked meanwhile fails the FK check: drop the chunk, never retry-loop.
      await storeLibrary(env, m.body).catch((e) => console.warn(`library chunk skipped: ${e}`));
      m.ack();
      continue;
    }
    const q = m.body;
    const res = q.forum
      ? await discord(env, 'POST', `/channels/${q.channelId}/threads`, { name: (q.thread ?? 'Yoink alert').slice(0, 100), message: q.message })
      : await discord(env, 'POST', `/channels/${q.channelId}/messages`, {
          ...q.message,
          ...(q.replyTo ? { message_reference: { message_id: q.replyTo, fail_if_not_exists: false } } : {}),
        });

    if (res.status === 403 || res.status === 404) {
      // Channel deleted or Yoink lost access: stop sending there.
      await env.DB.prepare(`DELETE FROM guild_subscriptions WHERE channel_id = ?`).bind(q.channelId).run();
      console.warn(`pruned channel ${q.channelId} (${res.status})`);
      m.ack();
    } else if (res.status === 429 || res.status >= 500) {
      const wait = Number((await res.json<{ retry_after?: number }>().catch(() => ({}) as { retry_after?: number })).retry_after ?? 5);
      m.retry({ delaySeconds: Math.ceil(wait) + 1 });
    } else if (!res.ok) {
      console.error(`discord ${res.status} for ${q.channelId}: ${(await res.text()).slice(0, 300)}`);
      m.ack(); // a malformed payload won't fix itself
    } else {
      if (q.crosspost) {
        const { id } = await res.json<{ id: string }>();
        await discord(env, 'POST', `/channels/${q.channelId}/messages/${id}/crosspost`);
      }
      // Follow-up parts of a long hub post, in order, inside this one Queue message. Best effort and
      // never retried: part one is already posted, so a retry would post it twice.
      for (const part of q.more ?? []) {
        await new Promise((r) => setTimeout(r, 500));
        const r = await discord(env, 'POST', `/channels/${q.channelId}/messages`, part);
        if (!r.ok) {
          console.error(`hub part failed ${r.status} in ${q.channelId}: ${(await r.text()).slice(0, 200)}`);
          break;
        }
        if (q.crosspost) await discord(env, 'POST', `/channels/${q.channelId}/messages/${(await r.json<{ id: string }>()).id}/crosspost`);
      }
      m.ack();
    }
  }
}

/** One chunk of a large Steam library (queued by /link-steam). */
async function storeLibrary(env: Env, msg: LibraryMsg): Promise<void> {
  await env.DB.batch(gameInserts(msg.discordId, msg.games, 'owned').map((q) => env.DB.prepare(q.sql).bind(...q.params)));
}

// ---------- cron ----------

/** Triggers the GitHub Actions poller: reliable timing without GitHub's own `schedule:` delays. */
export async function dispatchPoll(env: Env, feeds: string): Promise<void> {
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${env.GITHUB_WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'yoink-worker',
    },
    body: JSON.stringify({ ref: 'main', inputs: { feeds } }),
  });
  if (!res.ok) console.error(`workflow dispatch failed ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

/** Due "Remind Me" pings, plus housekeeping. Channel posts only: Yoink never DMs. */
export async function cronHousekeeping(env: Env): Promise<void> {
  const ts = Math.floor(Date.now() / 1000);
  const { results } = await env.DB.prepare(`SELECT discord_id, channel_id, message_id FROM reminders WHERE due_at <= ? LIMIT 100`)
    .bind(ts)
    .all<{ discord_id: string; channel_id: string; message_id: string }>();
  if (results.length) {
    await env.ALERTS.sendBatch(
      results.map((r) => ({
        body: {
          channelId: r.channel_id,
          replyTo: r.message_id,
          message: { ...message([text(`🔔 <@${r.discord_id}> reminder: this one's still worth a look.`)]), allowed_mentions: { users: [r.discord_id] } },
        },
      })),
    );
  }
  await env.DB.batch([
    ...results.map((r) => env.DB.prepare(`DELETE FROM reminders WHERE discord_id = ? AND message_id = ?`).bind(r.discord_id, r.message_id)),
    env.DB.prepare(`DELETE FROM alert_state_hashes WHERE updated_at < ?`).bind(ts - 90 * 86400),
  ]);
}

/** Keeps global slash commands in sync with worker/commands.ts. Runs on Discord's PING and on cron; PUTs only on change. */
export async function syncCommands(env: Env): Promise<void> {
  if (!env.DISCORD_APPLICATION_ID || !env.DISCORD_BOT_TOKEN) return;
  const hash = await hashOf(COMMANDS);
  const row = await env.DB.prepare(`SELECT hash FROM alert_state_hashes WHERE key = 'meta:commands'`).first<{ hash: string }>();
  if (row?.hash === hash) return;
  const res = await discord(env, 'PUT', `/applications/${env.DISCORD_APPLICATION_ID}/commands`, COMMANDS);
  if (!res.ok) return console.error(`command sync failed ${res.status}: ${(await res.text()).slice(0, 300)}`);
  // ponytail: stored in alert_state_hashes with a far-future timestamp so the 90-day prune never drops it
  await env.DB.prepare(
    `INSERT INTO alert_state_hashes (key, hash, updated_at) VALUES ('meta:commands', ?, 4102444800)
     ON CONFLICT (key) DO UPDATE SET hash = excluded.hash`,
  ).bind(hash).run();
  console.log(`synced ${COMMANDS.length} slash commands`);
}
