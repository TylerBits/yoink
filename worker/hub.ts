// Game update hub: one Announcement channel per game in Yoink's hub guild(s); servers attach to it with
// Discord's channel Following, so Discord does the fan-out. Every Discord REST call here runs deferred.
import { COLOR } from '../shared/brand.ts';
import { infoCard } from '../shared/cards.ts';
import type { Message } from '../shared/components.ts';
import { channelSlug } from '../shared/format.ts';
import { sourceName } from '../shared/sources.ts';
import { discord } from './discord.ts';
import type { Env } from './env.ts';

export const HUB_GUILD_MAX = 480; // D1 count per hub guild; Discord's hard cap is 500 (error 30013)
export const FOLLOW_PREFIX = 'k:';
const UNKNOWN_WEBHOOK = 10015;

export interface Game {
  key: string;
  name: string;
  appId: number | null;
}

const now = () => Math.floor(Date.now() / 1000);
const errorCode = async (res: Response) => (await res.json<{ code?: number }>().catch(() => ({}) as { code?: number })).code;

/** `730:Name` (Steam search) or `k:mc:java` (curated / hub key) → game_key + name. */
export function parseFollowGame(value: string | undefined): Game | null {
  if (value?.startsWith(FOLLOW_PREFIX)) {
    const key = value.slice(FOLLOW_PREFIX.length);
    const steam = key.match(/^steam:(\d+)$/);
    return { key, name: sourceName(key) ?? key, appId: steam ? Number(steam[1]) : null };
  }
  const m = value?.match(/^(\d+)(?::(.*))?$/);
  return m ? { key: `steam:${m[1]}`, name: m[2] || `App ${m[1]}`, appId: Number(m[1]) } : null;
}

const hubChannelOf = (env: Env, key: string) =>
  env.DB.prepare(`SELECT channel_id FROM hub_channels WHERE game_key = ?`).bind(key).first<{ channel_id: string }>();

/**
 * Records a freshly created hub channel. If a concurrent /follow won the race, the duplicate Discord
 * channel is deleted and the winner's channel id returned.
 */
export async function claimHubChannel(env: Env, g: Game, guild: string, channelId: string): Promise<string> {
  const res = await env.DB.prepare(
    `INSERT OR IGNORE INTO hub_channels (game_key, app_id, name, guild_id, channel_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(g.key, g.appId, g.name, guild, channelId, now())
    .run();
  if (res.meta.changes > 0) return channelId;
  await discord(env, 'DELETE', `/channels/${channelId}`);
  return (await hubChannelOf(env, g.key))!.channel_id;
}

/** The game's hub Announcement channel, created (uncategorized) in the first hub guild with room. */
export async function ensureHub(env: Env, g: Game): Promise<string | null> {
  const row = await hubChannelOf(env, g.key);
  if (row) return row.channel_id;
  for (const guild of (env.HUB_GUILD_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const used = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_channels WHERE guild_id = ?`).bind(guild).first<{ n: number }>();
    if ((used?.n ?? 0) >= HUB_GUILD_MAX) continue;
    const res = await discord(env, 'POST', `/guilds/${guild}/channels`, {
      name: channelSlug(g.name),
      type: 5, // Announcement (the hub guild must have Community enabled)
      parent_id: null, // never in a category: categories cap at 50 channels
      topic: `Official ${g.name} updates, posted by Yoink. Use /follow in your server to get them there.`.slice(0, 1024),
    });
    if (res.ok) return claimHubChannel(env, g, guild, (await res.json<{ id: string }>()).id);
    const code = await errorCode(res);
    if (code === 30013) continue; // guild full on Discord's side (channels made by hand): try the next one
    throw new Error(`hub channel create failed ${res.status} (${code}) in ${guild}`);
  }
  return null;
}

// Follower count is exact: recounted from game_follows on every change, so it can never go negative.
const recount = (env: Env, key: string) =>
  env.DB.prepare(`UPDATE hub_channels SET followers = (SELECT COUNT(*) FROM game_follows WHERE game_key = ?1) WHERE game_key = ?1`).bind(key);

/** Follower webhook for a row without a stored id: the one in `channel` whose source is `hub`. */
async function scanWebhook(env: Env, channel: string, hub: string): Promise<string | null> {
  const res = await discord(env, 'GET', `/channels/${channel}/webhooks`);
  if (!res.ok) return null;
  const hooks = await res.json<{ id: string; type: number; source_channel?: { id: string } }[]>();
  return hooks.find((w) => w.type === 2 && w.source_channel?.id === hub)?.id ?? null;
}

/** False when Discord says the follower webhook is gone (deleted by hand in the server). */
export async function webhookAlive(env: Env, id: string): Promise<boolean> {
  const res = await discord(env, 'GET', `/webhooks/${id}`);
  if (res.ok) return true;
  return !(res.status === 404 || (await errorCode(res)) === UNKNOWN_WEBHOOK);
}

const FOLLOW_ERRORS: Record<number, string> = {
  30007: "That channel hit Discord's followed-channel or webhook limit (10 followed channels / 15 webhooks max). Pick a different text channel.",
  30058: "This server hit Discord's 1,000 webhook limit.",
};
const permsHint = (channel: string) =>
  `Yoink needs the **Manage Webhooks** permission in <#${channel}>. It is used only to attach or remove Discord Channel Following.`;

export async function follow(env: Env, g: Game | null, target: string | undefined, guild: string): Promise<Message> {
  if (!g || !target) return infoCard('Pick a game from the list as you type, and a channel.');
  const hub = await ensureHub(env, g);
  if (!hub) return infoCard('Game updates are not set up on this Yoink yet (no hub server with room configured).');

  const existing = await env.DB.prepare(`SELECT webhook_id FROM game_follows WHERE guild_id = ? AND game_key = ? AND channel_id = ?`)
    .bind(guild, g.key, target)
    .first<{ webhook_id: string | null }>();
  if (existing) {
    const id = existing.webhook_id ?? (await scanWebhook(env, target, hub));
    if (id && (await webhookAlive(env, id))) return infoCard(`<#${target}> already follows **${g.name}**.`);
    await env.DB.prepare(`DELETE FROM game_follows WHERE guild_id = ? AND game_key = ? AND channel_id = ?`).bind(guild, g.key, target).run();
  }

  const res = await discord(env, 'POST', `/channels/${hub}/followers`, { webhook_channel_id: target });
  if (!res.ok) {
    const code = await errorCode(res);
    if (code && FOLLOW_ERRORS[code]) return infoCard(FOLLOW_ERRORS[code]);
    if (code === 50013 || res.status === 403) return infoCard(permsHint(target));
    throw new Error(`follow failed ${res.status} (${code})`);
  }
  const { webhook_id } = await res.json<{ webhook_id: string }>();
  await env.DB.batch([
    env.DB.prepare(`INSERT OR REPLACE INTO game_follows (guild_id, game_key, channel_id, webhook_id) VALUES (?, ?, ?, ?)`).bind(guild, g.key, target, webhook_id),
    recount(env, g.key),
  ]);
  return infoCard(`### Following ${g.name}\nOfficial updates will appear in <#${target}> as they're posted.\n-# /unfollow to stop.`, true, COLOR.amber);
}

export async function unfollow(env: Env, g: Game | null, only: string | null, guild: string): Promise<Message> {
  if (!g) return infoCard('Pick a game from the list as you type.');
  const { results } = await env.DB.prepare(
    `SELECT f.channel_id, f.webhook_id, h.channel_id AS hub, h.name FROM game_follows f JOIN hub_channels h USING (game_key)
     WHERE f.guild_id = ?1 AND f.game_key = ?2 AND (?3 IS NULL OR f.channel_id = ?3)`,
  )
    .bind(guild, g.key, only)
    .all<{ channel_id: string; webhook_id: string | null; hub: string; name: string }>();
  if (!results.length) return infoCard(`This server isn't following **${g.name}**${only ? ` in <#${only}>` : ''}.`);
  const name = results[0].name; // the autocomplete passes the hub key, so take the display name from the hub row
  for (const r of results) {
    const id = r.webhook_id ?? (await scanWebhook(env, r.channel_id, r.hub));
    if (!id) continue; // already gone
    const res = await discord(env, 'DELETE', `/webhooks/${id}`);
    if (res.status === 403) return infoCard(permsHint(r.channel_id));
    // 404 / 10015: already removed by hand, which is what we wanted.
  }
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM game_follows WHERE guild_id = ?1 AND game_key = ?2 AND (?3 IS NULL OR channel_id = ?3)`).bind(guild, g.key, only),
    recount(env, g.key),
  ]);
  return infoCard(`Stopped **${name}** updates${only ? ` in <#${only}>` : ''}.`);
}

/**
 * Run after `/setup patches`: drops follows whose webhook was deleted by hand, so a dead follow can't keep
 * suppressing this server's per-server patch alerts forever.
 */
export async function pruneStaleFollows(env: Env, guild: string): Promise<number> {
  // ponytail: checks at most 40 follows per run (Workers Free allows 50 subrequests); rerun /setup for more
  const { results } = await env.DB.prepare(`SELECT game_key, channel_id, webhook_id FROM game_follows WHERE guild_id = ? AND webhook_id IS NOT NULL LIMIT 40`)
    .bind(guild)
    .all<{ game_key: string; channel_id: string; webhook_id: string }>();
  const dead = [];
  for (const r of results) if (!(await webhookAlive(env, r.webhook_id))) dead.push(r);
  if (!dead.length) return 0;
  await env.DB.batch([
    ...dead.map((r) => env.DB.prepare(`DELETE FROM game_follows WHERE guild_id = ? AND game_key = ? AND channel_id = ?`).bind(guild, r.game_key, r.channel_id)),
    ...[...new Set(dead.map((r) => r.game_key))].map((k) => recount(env, k)),
  ]);
  return dead.length;
}
