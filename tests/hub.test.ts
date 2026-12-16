// /follow hub logic against real SQLite (the actual migrations) with Discord stubbed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { claimHubChannel, follow, pruneStaleFollows, unfollow } from '../worker/hub.ts';

/** Just enough of D1's API over node:sqlite. */
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const m of ['0001_init.sql', '0004_hub.sql']) db.exec(readFileSync(new URL(`../migrations/${m}`, import.meta.url), 'utf8'));
  const stmt = (sql: string, params: unknown[] = []) => ({
    bind: (...p: unknown[]) => stmt(sql, p),
    first: async () => (db.prepare(sql).get(...(params as any[])) as any) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(params as any[])) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(params as any[])).changes) } }),
  });
  return { db, DB: { prepare: (sql: string) => stmt(sql), batch: async (s: any[]) => Promise.all(s.map((x) => x.all())) } };
}

/** Routes Discord calls to `handler`; records them. */
function stubDiscord(handler: (method: string, path: string) => [number, unknown]) {
  const calls: string[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace('/api/v10', '');
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${path}`);
    const [status, body] = handler(method, path);
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  }) as typeof fetch;
  return calls;
}

const game = { key: 'steam:730', name: 'Counter-Strike 2', appId: 730 };

test('claimHubChannel: losing a creation race deletes the duplicate channel and returns the winner', async () => {
  const { DB } = d1();
  const env = { DB, HUB_GUILD_IDS: 'hub1' } as any;
  const calls = stubDiscord(() => [204, {}]);
  assert.equal(await claimHubChannel(env, game, 'hub1', 'chanA'), 'chanA');
  assert.equal(await claimHubChannel(env, game, 'hub1', 'chanB'), 'chanA');
  assert.deepEqual(calls, ['DELETE /channels/chanB']);
});

test('follow stores webhook_id, detects a live duplicate, and re-follows after a stale webhook', async () => {
  const { DB, db } = d1();
  const env = { DB, HUB_GUILD_IDS: 'hub1' } as any;
  let alive = true;
  let n = 0;
  const calls = stubDiscord((method, path) => {
    if (method === 'POST' && path === '/guilds/hub1/channels') return [201, { id: 'hubchan' }];
    if (method === 'POST' && path === '/channels/hubchan/followers') return [200, { channel_id: 'hubchan', webhook_id: `wh${++n}` }];
    if (method === 'GET' && path.startsWith('/webhooks/')) return alive ? [200, {}] : [404, { code: 10015 }];
    return [500, {}];
  });

  await follow(env, game, 'target', 'g1');
  assert.deepEqual(db.prepare(`SELECT webhook_id FROM game_follows`).all().map((r) => ({ ...r })), [{ webhook_id: 'wh1' }]);
  assert.equal((db.prepare(`SELECT followers FROM hub_channels`).get() as any).followers, 1);

  const dup = await follow(env, game, 'target', 'g1');
  assert.match(JSON.stringify(dup), /already follows/);
  assert.equal(calls.filter((c) => c.endsWith('/followers')).length, 1, 'no second follower webhook');

  alive = false; // admin deleted the webhook by hand
  await follow(env, game, 'target', 'g1');
  assert.deepEqual(db.prepare(`SELECT webhook_id FROM game_follows`).all().map((r) => ({ ...r })), [{ webhook_id: 'wh2' }]);
  assert.equal(calls.filter((c) => c === 'POST /guilds/hub1/channels').length, 1, 'hub channel created once');
});

test('follow maps Discord limit and permission errors', async () => {
  const { DB } = d1();
  const env = { DB, HUB_GUILD_IDS: 'hub1' } as any;
  for (const [status, code, re] of [
    [400, 30007, /10 followed channels \/ 15 webhooks/],
    [400, 30058, /1,000 webhook limit/],
    [403, 50013, /Manage Webhooks/],
  ] as const) {
    stubDiscord((method, path) => (path === '/guilds/hub1/channels' ? [201, { id: 'hubchan' }] : [status, { code }]));
    assert.match(JSON.stringify(await follow(env, game, 'target', 'g1')), re);
  }
});

test('hub guild full on Discord (30013) falls over to the next guild', async () => {
  const { DB } = d1();
  const env = { DB, HUB_GUILD_IDS: 'full, hub2' } as any;
  stubDiscord((method, path) => {
    if (path === '/guilds/full/channels') return [400, { code: 30013 }];
    if (path === '/guilds/hub2/channels') return [201, { id: 'c2' }];
    return [200, { webhook_id: 'wh' }];
  });
  await follow(env, game, 'target', 'g1');
  assert.equal((await DB.prepare(`SELECT guild_id FROM hub_channels`).first()).guild_id, 'hub2');
});

test('unfollow deletes by webhook_id (404 = already gone), pruneStaleFollows drops dead rows, counts stay >= 0', async () => {
  const { DB, db } = d1();
  const env = { DB, HUB_GUILD_IDS: 'hub1' } as any;
  db.exec(`INSERT INTO hub_channels (game_key, app_id, name, guild_id, channel_id, followers, created_at) VALUES ('steam:730', 730, 'CS2', 'hub1', 'hubchan', 2, 0)`);
  db.exec(`INSERT INTO game_follows VALUES ('g1', 'steam:730', 'a', 'whA'), ('g1', 'steam:730', 'b', 'whB')`);

  const calls = stubDiscord((method, path) => (path === '/webhooks/whB' ? [404, { code: 10015 }] : [204, {}]));
  await unfollow(env, game, 'b', 'g1');
  assert.deepEqual(calls, ['DELETE /webhooks/whB']);
  assert.equal((db.prepare(`SELECT followers FROM hub_channels`).get() as any).followers, 1);

  stubDiscord(() => [404, { code: 10015 }]);
  assert.equal(await pruneStaleFollows(env, 'g1'), 1);
  assert.equal((db.prepare(`SELECT followers FROM hub_channels`).get() as any).followers, 0);
  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM game_follows`).get() as any).n, 0);
});
