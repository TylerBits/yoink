import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { IS_COMPONENTS_V2, gallery, message, relabel, text, validateMessage } from '../shared/components.ts';
import { dropCard } from '../shared/cards.ts';
import { normalizeCampaigns } from '../shared/drops.ts';
import { classifyFreebie, type GamerPowerItem } from '../shared/freebies.ts';
import { money, parseRegion, regionFromLocale } from '../shared/format.ts';
import { changedOnly, hashOf, stableStringify } from '../shared/hash.ts';
import { dealBadge, pickDeal, type ItadEntry } from '../shared/itad.ts';
import { sampleMessages } from '../shared/samples.ts';
import { filterPatchNotes, privacyStatus, resolveSteamId } from '../shared/steam.ts';

// ---------- hash-diffing ----------

test('stableStringify ignores key order', () => {
  assert.equal(stableStringify({ b: 1, a: [2, { d: 3, c: 4 }] }), stableStringify({ a: [2, { c: 4, d: 3 }], b: 1 }));
});

test('hashOf is stable and content-sensitive', async () => {
  assert.equal(await hashOf({ price: 9.99, shop: 'GOG' }), await hashOf({ shop: 'GOG', price: 9.99 }));
  assert.notEqual(await hashOf({ price: 9.99 }), await hashOf({ price: 9.98 }));
});

test('changedOnly skips unchanged hashes (no D1 write)', () => {
  const stored = new Map([['a', 'h1'], ['b', 'h2']]);
  const items = [{ key: 'a', hash: 'h1' }, { key: 'b', hash: 'NEW' }, { key: 'c', hash: 'h3' }];
  assert.deepEqual(changedOnly(items, stored).map((i) => i.key), ['b', 'c']);
});

// ---------- Steam privacy fallback ----------

test('privacyStatus flags private and partial profiles', () => {
  assert.equal(privacyStatus(0, 0), 'private');
  assert.equal(privacyStatus(120, 0), 'partial');
  assert.equal(privacyStatus(0, 5), 'partial');
  assert.equal(privacyStatus(120, 5), 'public');
});

test('resolveSteamId accepts IDs and profile URLs without calling Steam', async () => {
  assert.equal(await resolveSteamId('76561197960287930', ''), '76561197960287930');
  assert.equal(await resolveSteamId('https://steamcommunity.com/profiles/76561197960287930/', ''), '76561197960287930');
});

test('privacy card is ephemeral, valid V2, and points to /track', () => {
  const card = sampleMessages().privacy;
  assert.deepEqual(validateMessage(card), []);
  assert.ok(card.flags & 64);
  assert.match(JSON.stringify(card), /\/track/);
});

// ---------- patch-note filtering ----------

test('filterPatchNotes keeps only official patchnotes announcements', () => {
  const base = { gid: '1', title: 'Update', url: 'https://x', date: 1, contents: '[b]Fixed[/b] a <i>crash</i>' };
  const notes = filterPatchNotes(
    [
      { ...base, gid: '1', feedname: 'steam_community_announcements', tags: ['patchnotes'] },
      { ...base, gid: '2', feedname: 'steam_community_announcements', tags: [] },
      { ...base, gid: '3', feedname: 'pcgamer', tags: ['patchnotes'] },
      { ...base, gid: '4', feedname: 'steam_community_announcements' },
    ],
    730,
  );
  assert.deepEqual(notes.map((n) => n.gid), ['1']);
  assert.equal(notes[0].excerpt, 'Fixed a crash');
});

// ---------- deals ----------

const usd = (amount: number) => ({ amount, currency: 'USD' });

test('dealBadge tiers, and no badge across currencies', () => {
  assert.equal(dealBadge(usd(9), 'N', usd(10)), 'NEW HISTORICAL LOW');
  assert.equal(dealBadge(usd(9), null, usd(10)), 'NEW HISTORICAL LOW');
  assert.equal(dealBadge(usd(10), null, usd(10)), 'MATCHES HISTORICAL LOW');
  assert.equal(dealBadge(usd(10.9), null, usd(10)), 'NEAR LOW');
  assert.equal(dealBadge(usd(15), null, usd(10)), null);
  assert.equal(dealBadge(usd(5), 'N', { amount: 10, currency: 'NZD' }), null);
});

test('pickDeal ignores keyshops and benchmarks Steam', () => {
  const entry: ItadEntry = {
    id: 'g',
    historyLow: { all: usd(20) },
    deals: [
      { shop: { id: 1, name: 'Kinguin' }, price: usd(5), cut: 90, url: 'https://keyshop' },
      { shop: { id: 61, name: 'Steam' }, price: usd(30), regular: usd(60), cut: 50, url: 'https://steam' },
      { shop: { id: 6, name: 'Fanatical' }, price: usd(20), regular: usd(60), cut: 67, url: 'https://itad.link/abc' },
    ],
  };
  const d = pickDeal(entry, 1, 'Game', 'US')!;
  assert.equal(d.shop, 'Fanatical');
  assert.equal(d.url, 'https://itad.link/abc'); // passed through untouched
  assert.equal(d.steamPrice, 30);
  assert.equal(d.badge, 'MATCHES HISTORICAL LOW');
});

test('money always shows the currency code', () => {
  assert.equal(money(23.99, 'USD'), '$23.99 USD');
  assert.equal(money(1500, 'JPY'), '¥1,500 JPY');
  assert.equal(parseRegion('nz'), 'NZ');
  assert.equal(parseRegion('NZL'), null);
  assert.equal(regionFromLocale('en-GB'), 'GB');
  assert.equal(regionFromLocale('fr'), 'US');
});

// ---------- drops + freebies ----------

test('normalizeCampaigns parses the dropsalerts feed into a valid MediaGallery card', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/drops.json', import.meta.url), 'utf8'));
  const drops = normalizeCampaigns(fixture.games, new Date('2026-12-15T00:00:00Z'));
  assert.ok(drops.length > 0);
  assert.equal(drops[0].game, 'Rust');
  assert.ok(drops[0].rewards.length > 0);
  const card = dropCard(drops[0]);
  assert.deepEqual(validateMessage(card), []);
  assert.match(JSON.stringify(card), /"type":12/);
  assert.match(JSON.stringify(card), /<t:\d+:R>/);
  assert.equal(normalizeCampaigns(fixture.games, new Date('2030-01-01')).length, 0, 'ended campaigns dropped');
});

test('classifyFreebie separates keep-forever from free weekends', () => {
  const base: GamerPowerItem = {
    id: 1,
    title: 'Cool Game (Epic Games) Giveaway',
    worth: '$19.99',
    image: 'https://i',
    description: 'Grab it free',
    open_giveaway_url: 'https://g',
    type: 'Game',
    platforms: 'PC, Epic Games Store',
    end_date: '2026-12-20 23:59:00',
    status: 'Active',
  };
  const keep = classifyFreebie(base)!;
  assert.equal(keep.kind, 'keep');
  assert.equal(keep.title, 'Cool Game');
  assert.equal(keep.endsAt, '2026-12-20T23:59:00Z');
  assert.equal(classifyFreebie({ ...base, title: 'Cool Game Free Weekend' })!.kind, 'temporary');
  assert.equal(classifyFreebie({ ...base, type: 'DLC' }), null);
  assert.equal(classifyFreebie({ ...base, end_date: 'N/A' })!.endsAt, null);
});

// ---------- Components V2 payloads ----------

test('every sample card is valid Components V2 with flag 32768', () => {
  assert.equal(IS_COMPONENTS_V2, 32768);
  for (const [name, msg] of Object.entries(sampleMessages())) {
    assert.ok(msg.flags & IS_COMPONENTS_V2, name);
    assert.deepEqual(validateMessage(msg), [], name);
    assert.deepEqual(msg.allowed_mentions, { parse: [] }, `${name} must not ping by default`);
  }
});

test('deal card carries the affiliate disclosure and footer', () => {
  const json = JSON.stringify(sampleMessages().deal);
  assert.match(json, /Official authorized stores via ITAD/);
  assert.match(json, /Spotted by Yoink • \/deal/);
  assert.match(json, /Yoinked \(0\)/);
  assert.match(json, /W Deal/);
});

test('validator catches limit violations', () => {
  assert.ok(validateMessage({ ...message([text('x')]), flags: 0 }).some((e) => e.includes('32768')));
  assert.ok(validateMessage({ ...message([text('x')]), content: 'hi' } as any).length);
  const tooMany = message(Array.from({ length: 41 }, () => text('x')));
  assert.ok(validateMessage(tooMany).some((e) => e.includes('exceeds 40')));
  assert.ok(validateMessage(message([text('x'.repeat(4001))])).some((e) => e.includes('4000')));
  const g = gallery(Array.from({ length: 12 }, () => ({ url: 'https://a' })))!;
  assert.equal((g.items as unknown[]).length, 10, 'gallery builder caps at 10');
});

test('relabel updates only the clicked counter button', () => {
  const card = sampleMessages().deal;
  const out = relabel(card.components, 'y:yoinked', 'Yoinked (3)');
  assert.match(JSON.stringify(out), /Yoinked \(3\)/);
  assert.match(JSON.stringify(card.components), /Yoinked \(0\)/, 'original untouched');
});
