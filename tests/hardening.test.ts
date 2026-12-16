import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { classifyFreebie, isSteamFreebie, passesReviews, steamAppIdFrom, type GamerPowerItem } from '../shared/freebies.ts';
import { isHubDrop } from '../jobs/drops.ts';
import { MAX_ROWS_PER_INSERT, chunkedInsert, gameInserts } from '../worker/sql.ts';
import { feedsFor } from '../worker/cadence.ts';

const gp = (over: Partial<GamerPowerItem> = {}): GamerPowerItem => ({
  id: 1, title: 'Game Giveaway', worth: '$9.99', image: 'https://i', description: '', open_giveaway_url: 'https://g',
  type: 'Game', platforms: 'PC, Steam', end_date: 'N/A', status: 'Active', ...over,
});

test('GamerPower: only full games on Steam / Epic / GOG', () => {
  assert.ok(classifyFreebie(gp()));
  assert.ok(classifyFreebie(gp({ platforms: 'PC, Epic Games Store' })));
  assert.ok(classifyFreebie(gp({ platforms: 'PC, GOG' })));
  assert.equal(classifyFreebie(gp({ type: 'DLC' })), null);
  assert.equal(classifyFreebie(gp({ type: 'Early Access' })), null);
  assert.equal(classifyFreebie(gp({ platforms: 'Android, iOS' })), null);
  assert.equal(classifyFreebie(gp({ platforms: 'PC, Itch.io' })), null);
  assert.equal(classifyFreebie(gp({ platforms: 'PC, Steam, Android' })), null);
  assert.equal(classifyFreebie(gp({ status: 'Expired' })), null);
  assert.ok(isSteamFreebie(classifyFreebie(gp())!));
  assert.ok(!isSteamFreebie(classifyFreebie(gp({ platforms: 'PC, Epic Games Store' }))!));
});

test('Steam freebie review gate: >=75% positive and >=250 reviews', () => {
  assert.ok(passesReviews(750, 1000));
  assert.ok(passesReviews(188, 250));
  assert.ok(!passesReviews(187, 250), 'just under 75%');
  assert.ok(!passesReviews(249, 249), 'too few reviews');
  assert.equal(steamAppIdFrom('see https://store.steampowered.com/app/1145360/Hades/'), 1145360);
  assert.equal(steamAppIdFrom(undefined, 'no link'), null);
});

test('Hub drops: 3+ owners, cold start, or curated top game', () => {
  assert.ok(isHubDrop('Some Indie', 3, 500));
  assert.ok(!isHubDrop('Some Indie', 2, 500));
  assert.ok(isHubDrop('Some Indie', 1, 9), 'cold start: <10 linked users and an owner');
  assert.ok(!isHubDrop('Some Indie', 0, 9));
  assert.ok(!isHubDrop('Some Indie', 1, 10));
  assert.ok(isHubDrop('Rust', 0, 500));
  assert.ok(isHubDrop('Path of Exile 2', 0, 500));
  assert.ok(isHubDrop("Tom Clancy's Rainbow Six Siege".replace("Tom Clancy's ", ''), 0, 500));
});

test('D1 inserts never exceed 100 bound parameters', () => {
  const games = Array.from({ length: 2345 }, (_, i) => ({ appid: i, name: `G${i}` }));
  const stmts = gameInserts('123', games, 'owned');
  assert.equal(MAX_ROWS_PER_INSERT, 20);
  for (const s of stmts) {
    assert.ok(s.params.length <= 100, `${s.params.length} params`);
    assert.equal((s.sql.match(/\?/g) ?? []).length, s.params.length);
  }
  const rows = chunkedInsert('INSERT INTO t (a, b, c, d, e)', 5, Array.from({ length: 41 }, () => [1, 2, 3, 4, 5]));
  assert.deepEqual(rows.map((r) => r.params.length), [100, 100, 5]);
});

test('cron gating: freebies + patches only on the top-of-hour run', () => {
  assert.equal(feedsFor(Date.UTC(2026, 0, 1, 12, 0)), 'deals drops freebies patches');
  assert.equal(feedsFor(Date.UTC(2026, 0, 1, 12, 30)), 'deals drops');
});

test('no bits-bot references or old IDs anywhere in the repo', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const skip = new Set(['node_modules', '.git', '.wrangler', 'package-lock.json', 'hardening.test.ts']);
  const banned = /bits[-_ ]?bot|1579407578327293954|1505817930720350229|1365595851581292585|76561198299268369/i;
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (skip.has(name)) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      // setup.ps1 names bits-bot only in its refuse-to-run guard
      else if (readFileSync(p, 'latin1').split('\n').some((l) => banned.test(l) && !l.includes('Refusing to run'))) hits.push(p);
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});
