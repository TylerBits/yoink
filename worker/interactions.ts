// Discord HTTP interactions. Slow commands defer (type 5) and finish in ctx.waitUntil.
import { BTN, REMIND_HOURS, dealCard, dropCard, infoCard, patchCard, privacyCard } from '../shared/cards.ts';
import { COLOR } from '../shared/brand.ts';
import { EPHEMERAL, IS_COMPONENTS_V2, relabel, type Component, type Message } from '../shared/components.ts';
import { normalizeName, parseRegion, regionFromLocale, stamp } from '../shared/format.ts';
import { dropKeys } from '../shared/drops.ts';
import { lookupDeal } from '../shared/itad.ts';
import { fetchAppNames, fetchOwned, fetchPatchNotes, fetchWishlist, privacyStatus, resolveSteamId, searchApps } from '../shared/steam.ts';
import type { Deal, Drop, Feed, LibraryMsg, Snapshot } from '../shared/types.ts';
import { editOriginal } from './discord.ts';
import { FOLLOW_PREFIX, follow, parseFollowGame, pruneStaleFollows, unfollow } from './hub.ts';
import { searchSources } from '../shared/sources.ts';
import { gameInserts } from './sql.ts';
import type { Env } from './env.ts';

const TYPE = { PING: 1, COMMAND: 2, COMPONENT: 3, AUTOCOMPLETE: 4 };
const REPLY = { PONG: 1, MESSAGE: 4, DEFERRED: 5, UPDATE: 7, CHOICES: 8 };

interface Interaction {
  type: number;
  token: string;
  locale?: string;
  guild_id?: string;
  channel_id?: string;
  member?: { user: { id: string } };
  user?: { id: string };
  authorizing_integration_owners?: Record<string, string>;
  data?: {
    name?: string;
    custom_id?: string;
    options?: { name: string; value: string; focused?: boolean }[];
    resolved?: { channels?: Record<string, { type: number }> };
  };
  message?: { id: string; components: Component[] };
}

const json = (body: unknown) => Response.json(body);
const respond = (msg: Message) => json({ type: REPLY.MESSAGE, data: msg });
const say = (body: string, ephemeral = true) => respond(infoCard(body, ephemeral));
const now = () => Math.floor(Date.now() / 1000);
const LIBRARY_INLINE_MAX = 250; // above this, library writes go through the Queue (10 ms CPU cap)

const opt = (i: Interaction, name: string) => i.data?.options?.find((o) => o.name === name)?.value;
const userId = (i: Interaction) => (i.member?.user ?? i.user)!.id;
/** Present only when Yoink is installed to this server (not just a user-install used here). */
const installedGuild = (i: Interaction) => (i.guild_id && i.authorizing_integration_owners?.['0'] === i.guild_id ? i.guild_id : null);

/** `730:Counter-Strike 2` (autocomplete value) → id + name. */
function parseGame(value: string | undefined): { id: number; name: string } | null {
  const m = value?.match(/^(\d+)(?::(.*))?$/);
  return m ? { id: Number(m[1]), name: m[2] || `App ${m[1]}` } : null;
}

async function regionFor(env: Env, i: Interaction): Promise<string> {
  const row = await env.DB.prepare(
    `SELECT COALESCE((SELECT region FROM users WHERE discord_id = ?1), (SELECT region FROM guilds WHERE guild_id = ?2)) AS region`,
  )
    .bind(userId(i), i.guild_id ?? '')
    .first<{ region: string | null }>();
  return row?.region ?? regionFromLocale(i.locale);
}

/** Creates the user row on first use and remembers servers (with Yoink installed) they use it in. */
function touchUser(env: Env, i: Interaction): D1PreparedStatement[] {
  const id = userId(i);
  const stmts = [env.DB.prepare(`INSERT OR IGNORE INTO users (discord_id, region) VALUES (?, ?)`).bind(id, regionFromLocale(i.locale))];
  const guild = installedGuild(i);
  if (guild) stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO user_guilds (discord_id, guild_id) VALUES (?, ?)`).bind(id, guild));
  return stmts;
}

async function readSnapshot<T>(env: Env, name: string): Promise<Snapshot<T> | null> {
  const row = await env.DB.prepare(`SELECT body FROM snapshots WHERE name = ?`).bind(name).first<{ body: string }>();
  return row ? (JSON.parse(row.body) as Snapshot<T>) : null;
}

/** Defer now, finish within the 15-minute token window. Errors become a friendly card. */
function defer(env: Env, ctx: ExecutionContext, i: Interaction, work: () => Promise<Message>, ephemeral = false): Response {
  ctx.waitUntil(
    work()
      .catch((e) => {
        console.error(`/${i.data?.name} failed`, e);
        return infoCard('Something went wrong talking to Steam or the deal feeds. Try again in a minute.');
      })
      .then((msg) => editOriginal(env, i.token, { ...msg, flags: msg.flags & ~EPHEMERAL })),
  );
  return json({ type: REPLY.DEFERRED, data: { flags: ephemeral ? EPHEMERAL : 0 } });
}

// ---------- commands ----------

async function linkSteam(env: Env, i: Interaction): Promise<Message> {
  const region = parseRegion(opt(i, 'region')) ?? (await regionFor(env, i));
  const steamId = await resolveSteamId(opt(i, 'profile') ?? '', env.STEAM_API_KEY);
  if (!steamId) return infoCard("Couldn't find that Steam profile. Paste your profile URL, e.g. `https://steamcommunity.com/id/yourname`.");

  const [owned, wishlist] = await Promise.all([fetchOwned(steamId, env.STEAM_API_KEY), fetchWishlist(steamId)]);
  const privacy = privacyStatus(owned.length, wishlist.length);
  const names = new Map<number, string>(owned.filter((g) => g.name).map((g) => [g.appid, g.name!]));
  const missing = wishlist.filter((a) => !names.has(a)).slice(0, 300);
  if (missing.length) for (const [id, n] of await fetchAppNames(missing, region)) names.set(id, n);

  const id = userId(i);
  const stmts = [
    ...touchUser(env, i),
    env.DB.prepare(
      `UPDATE users SET steam_id64 = ?, region = ?, privacy_status = ?, linked_at = ? WHERE discord_id = ?`,
    ).bind(steamId, region, privacy, now(), id),
    env.DB.prepare(`DELETE FROM user_tracked_games WHERE discord_id = ? AND source IN ('owned', 'wishlist')`).bind(id),
  ];
  const msgs: { body: LibraryMsg }[] = [];
  const bind = (q: { sql: string; params: unknown[] }) => env.DB.prepare(q.sql).bind(...q.params);
  stmts.push(...gameInserts(id, wishlist.map((appid) => ({ appid, name: names.get(appid) })), 'wishlist').map(bind));
  if (owned.length <= LIBRARY_INLINE_MAX) {
    stmts.push(...gameInserts(id, owned, 'owned').map(bind));
  } else {
    // Big library: wishlist is saved now; the library is written by the queue consumer, 100 games per message.
    for (let k = 0; k < owned.length; k += 100) {
      msgs.push({ body: { kind: 'library' as const, discordId: id, games: owned.slice(k, k + 100).map((g) => ({ appid: g.appid, name: g.name ?? null })) } });
    }
  }
  await env.DB.batch(stmts);
  // After the DELETE above, so queued chunks are never wiped.
  for (let k = 0; k < msgs.length; k += 100) await env.ALERTS.sendBatch(msgs.slice(k, k + 100));

  if (privacy !== 'public') return privacyCard(steamId, privacy === 'partial');
  return infoCard(
    `### Steam linked\nWatching **${wishlist.length}** wishlist games for historical lows and **${owned.length}** owned games for drops and patches. Prices in **${region}**.\n-# /unlink-steam deletes all of it at any time.`,
    true,
    COLOR.emerald,
  );
}

async function unlinkSteam(env: Env, i: Interaction): Promise<Response> {
  const id = userId(i);
  // GDPR/CCPA: hard-delete every row keyed by this Discord user.
  const tables = ['user_tracked_games', 'user_guilds', 'reactions', 'reminders', 'achievement_snapshots', 'coin_ledger', 'entitlements', 'users'];
  await env.DB.batch([
    ...tables.map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE discord_id = ?`).bind(id)),
    env.DB.prepare(`DELETE FROM tracked_apps WHERE app_id NOT IN (SELECT app_id FROM user_tracked_games)`),
  ]);
  return say('Done. Your Steam link, tracked games, reminders and reactions are permanently deleted.');
}

async function track(env: Env, i: Interaction, on: boolean): Promise<Response> {
  const g = parseGame(opt(i, 'game'));
  if (!g) return say('Pick a game from the list as you type.');
  const id = userId(i);
  if (on) {
    await env.DB.batch([
      ...touchUser(env, i),
      env.DB.prepare(`INSERT INTO tracked_apps (app_id, name) VALUES (?, ?) ON CONFLICT (app_id) DO UPDATE SET name = excluded.name`).bind(g.id, g.name),
      env.DB.prepare(`INSERT OR IGNORE INTO user_tracked_games (discord_id, app_id, source) VALUES (?, ?, 'manual')`).bind(id, g.id),
    ]);
    return say(`Tracking **${g.name}** for historical lows and official patch notes.`);
  }
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM user_tracked_games WHERE discord_id = ? AND app_id = ? AND source IN ('manual', 'wishlist')`).bind(id, g.id),
    env.DB.prepare(`DELETE FROM tracked_apps WHERE app_id = ? AND app_id NOT IN (SELECT app_id FROM user_tracked_games)`).bind(g.id),
  ]);
  return say(`Stopped tracking **${g.name}**.`);
}

async function deal(env: Env, i: Interaction): Promise<Message> {
  const g = parseGame(opt(i, 'game'));
  if (!g) return infoCard('Pick a game from the list as you type.');
  const region = await regionFor(env, i);
  const snap = await readSnapshot<Record<string, Deal>>(env, 'deals.json');
  const d = snap?.data[`${region}:${g.id}`] ?? (await lookupDeal(g.id, g.name, region, env.ITAD_API_KEY));
  return d ? dealCard(d) : infoCard(`No official-store price for **${g.name}** in **${region}** right now.`, false);
}

async function drops(env: Env, i: Interaction): Promise<Message> {
  const snap = await readSnapshot<Drop[]>(env, 'drops.json');
  if (!snap) return infoCard('Drops data is still warming up. Try again in a few minutes.');
  const wanted = opt(i, 'game');
  let keys: Set<string>;
  if (wanted) keys = new Set([normalizeName(wanted)]);
  else {
    const { results } = await env.DB.prepare(
      `SELECT a.name FROM user_tracked_games t JOIN tracked_apps a USING (app_id) WHERE t.discord_id = ? AND t.source = 'owned' AND a.name IS NOT NULL`,
    )
      .bind(userId(i))
      .all<{ name: string }>();
    if (!results.length) return infoCard('Link Steam with **/link-steam** (or pass `game:`) to see drops for your games.');
    keys = new Set(results.flatMap((r) => dropKeys(r.name)));
  }
  const live = snap.data.filter((d) => keys.has(normalizeName(d.game)) && Date.parse(d.endsAt) > Date.now());
  if (!live.length) return infoCard(wanted ? `No live drops for **${wanted}**.` : 'No live drops for games you own right now.', false);
  const msg = dropCard(live[0], live.slice(1));
  const age = Date.now() - Date.parse(snap.updatedAt);
  if (age > 2 * 3600_000) msg.components.push({ type: 10, content: `-# Drops feed last refreshed ${stamp(snap.updatedAt)}` });
  return msg;
}

async function patch(env: Env, i: Interaction): Promise<Message> {
  const g = parseGame(opt(i, 'game'));
  if (!g) return infoCard('Pick a game from the list as you type.');
  const [latest] = await fetchPatchNotes(g.id, 20);
  return latest ? patchCard(latest, g.name) : infoCard(`No official patch notes posted for **${g.name}** recently.`, false);
}

async function setup(env: Env, i: Interaction, ctx: ExecutionContext): Promise<Response> {
  const guild = installedGuild(i);
  if (!guild) return say('Add Yoink to this server first, then run /setup.');
  const feed = opt(i, 'feed') as Feed | undefined;
  const channel = opt(i, 'channel');
  const role = opt(i, 'role') ?? null;
  const regionInput = opt(i, 'region');
  const region = parseRegion(regionInput);
  if (regionInput && !region) return say('Region must be a two-letter country code, e.g. US, GB, NZ.');
  if (!feed && channel) return say('Pick which `feed` goes to that channel.');

  const stmts = [
    env.DB.prepare(`INSERT INTO guilds (guild_id, region, created_at) VALUES (?, ?, ?) ON CONFLICT (guild_id) DO NOTHING`).bind(guild, region ?? regionFromLocale(i.locale), now()),
  ];
  if (region) stmts.push(env.DB.prepare(`UPDATE guilds SET region = ? WHERE guild_id = ?`).bind(region, guild));
  let done = region ? `Server region set to **${region}**. ` : '';
  if (feed && channel) {
    const type = i.data?.resolved?.channels?.[channel]?.type ?? 0;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO guild_subscriptions (guild_id, feed, channel_id, channel_type, role_id) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (guild_id, feed) DO UPDATE SET channel_id = excluded.channel_id, channel_type = excluded.channel_type, role_id = excluded.role_id`,
      ).bind(guild, feed, channel, type, role),
    );
    done += `**${feed}** alerts go to <#${channel}>${type === 15 ? ' (one forum post per alert)' : ''}${role ? ` and ping <@&${role}>` : ''}.`;
  } else if (feed) {
    stmts.push(env.DB.prepare(`DELETE FROM guild_subscriptions WHERE guild_id = ? AND feed = ?`).bind(guild, feed));
    done += `**${feed}** alerts turned off.`;
  }
  await env.DB.batch(stmts);
  // A follow whose webhook was deleted by hand would otherwise suppress this server's patch alerts forever.
  if (feed === 'patches' && channel) ctx.waitUntil(pruneStaleFollows(env, guild).catch((e) => console.warn(`prune follows: ${e}`)));
  return say(done || 'Nothing to change. Pick a `feed` and `channel`, or a `region`.');
}

// ---------- buttons ----------

async function component(env: Env, i: Interaction): Promise<Response> {
  const id = i.data?.custom_id;
  const msg = i.message!;
  const user = userId(i);

  if (id === BTN.remind) {
    if (!installedGuild(i) || !i.channel_id) return say('Reminders work in servers that have Yoink installed.');
    const due = now() + REMIND_HOURS * 3600;
    await env.DB.prepare(`INSERT OR REPLACE INTO reminders (discord_id, channel_id, message_id, due_at) VALUES (?, ?, ?, ?)`)
      .bind(user, i.channel_id, msg.id, due)
      .run();
    return say(`🔔 I'll ping you in this channel ${stamp(due * 1000)}.`);
  }

  if (id === BTN.yoinked || id === BTN.w) {
    const kind = id === BTN.yoinked ? 'yoinked' : 'w';
    // Toggle: a second click takes it back.
    const removed = await env.DB.prepare(`DELETE FROM reactions WHERE message_id = ? AND kind = ? AND discord_id = ? RETURNING 1`)
      .bind(msg.id, kind, user)
      .first();
    const [, count] = await env.DB.batch<{ n: number }>([
      removed
        ? env.DB.prepare(`SELECT 1`)
        : env.DB.prepare(`INSERT OR IGNORE INTO reactions (message_id, kind, discord_id) VALUES (?, ?, ?)`).bind(msg.id, kind, user),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM reactions WHERE message_id = ? AND kind = ?`).bind(msg.id, kind),
    ]);
    const n = count.results[0]?.n ?? 0;
    const label = kind === 'yoinked' ? `Yoinked (${n})` : n ? `W Deal (${n})` : 'W Deal';
    return json({ type: REPLY.UPDATE, data: { flags: IS_COMPONENTS_V2, components: relabel(msg.components, id, label) } });
  }
  return say('That button has expired.');
}

// ---------- autocomplete ----------

async function autocomplete(env: Env, i: Interaction): Promise<Response> {
  const focused = i.data?.options?.find((o) => o.focused);
  const term = String(focused?.value ?? '').trim();
  let choices: { name: string; value: string }[] = [];
  if (i.data?.name === 'untrack') {
    const { results } = await env.DB.prepare(
      `SELECT DISTINCT t.app_id, a.name FROM user_tracked_games t JOIN tracked_apps a USING (app_id)
       WHERE t.discord_id = ? AND t.source IN ('manual', 'wishlist') AND a.name LIKE ? ORDER BY a.name LIMIT 25`,
    )
      .bind(userId(i), `%${term}%`)
      .all<{ app_id: number; name: string }>();
    choices = results.map((r) => ({ name: r.name.slice(0, 100), value: `${r.app_id}:${r.name}`.slice(0, 100) }));
  } else if (i.data?.name === 'unfollow') {
    const { results } = await env.DB.prepare(
      `SELECT DISTINCT h.game_key, h.name FROM game_follows f JOIN hub_channels h USING (game_key)
       WHERE f.guild_id = ? AND h.name LIKE ? ORDER BY h.name LIMIT 25`,
    )
      .bind(i.guild_id ?? '', `%${term}%`)
      .all<{ game_key: string; name: string }>();
    choices = results.map((r) => ({ name: r.name.slice(0, 100), value: `${FOLLOW_PREFIX}${r.game_key}` }));
  } else if (i.data?.name === 'follow') {
    choices = searchSources(term).map((s) => ({ name: `${s.name} (official feed)`.slice(0, 100), value: `${FOLLOW_PREFIX}${s.key}` }));
    if (term.length >= 2) {
      const steam = await searchApps(term, regionFromLocale(i.locale));
      choices.push(...steam.map((a) => ({ name: a.name.slice(0, 100), value: `${a.id}:${a.name}`.slice(0, 100) })));
    }
    choices = choices.slice(0, 25);
  } else if (term.length >= 2) {
    choices = (await searchApps(term, regionFromLocale(i.locale)))
      .slice(0, 25)
      .map((a) => ({ name: a.name.slice(0, 100), value: `${a.id}:${a.name}`.slice(0, 100) }));
  }
  return json({ type: REPLY.CHOICES, data: { choices } });
}

// ---------- entry ----------

export async function handleInteraction(i: Interaction, env: Env, ctx: ExecutionContext): Promise<Response> {
  switch (i.type) {
    case TYPE.PING:
      return json({ type: REPLY.PONG });
    case TYPE.AUTOCOMPLETE:
      return autocomplete(env, i).catch(() => json({ type: REPLY.CHOICES, data: { choices: [] } }));
    case TYPE.COMPONENT:
      return component(env, i);
    case TYPE.COMMAND:
      switch (i.data?.name) {
        case 'deal':
          return defer(env, ctx, i, () => deal(env, i));
        case 'drops':
          return defer(env, ctx, i, () => drops(env, i));
        case 'patch':
          return defer(env, ctx, i, () => patch(env, i));
        case 'link-steam':
          return defer(env, ctx, i, () => linkSteam(env, i), true);
        case 'unlink-steam':
          return unlinkSteam(env, i);
        case 'track':
          return track(env, i, true);
        case 'untrack':
          return track(env, i, false);
        case 'setup':
          return setup(env, i, ctx);
        case 'follow':
        case 'unfollow': {
          const guild = installedGuild(i);
          if (!guild) return say('Add Yoink to this server first.');
          const g = parseFollowGame(opt(i, 'game'));
          const channel = opt(i, 'channel');
          // Deferred (type 5, ephemeral): hub creation + follow chain several Discord calls.
          return defer(env, ctx, i, () => (i.data!.name === 'follow' ? follow(env, g, channel, guild) : unfollow(env, g, channel ?? null, guild)), true);
        }
      }
  }
  return say('Unknown command.');
}
