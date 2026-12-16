import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { IS_COMPONENTS_V2, gallery, message, relabel, text, validateMessage } from '../shared/components.ts';
import { PART_MAX_BYTES, PART_MAX_CHARS, bytes, dropCard, updateCard, updateEmbeds } from '../shared/cards.ts';
import { normalizeCampaigns } from '../shared/drops.ts';
import { classifyFreebie, type GamerPowerItem } from '../shared/freebies.ts';
import { bbcodeToMarkdown, channelSlug, money, parseRegion, regionFromLocale, splitText } from '../shared/format.ts';
import { changedOnly, hashOf, stableStringify } from '../shared/hash.ts';
import { dealBadge, pickDeal, type ItadEntry } from '../shared/itad.ts';
import { sampleMessages, samplePatch } from '../shared/samples.ts';
import { riotNotes } from '../shared/sources.ts';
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

test('filterPatchNotes keeps official patch notes, or all official news for hub games', () => {
  const base = { gid: '1', title: 'Developer Q&A', url: 'https://x', date: 1, contents: '[b]Fixed[/b] a <i>crash</i>' };
  const items = [
    { ...base, gid: '1', feedname: 'steam_community_announcements', tags: ['patchnotes'] },
    { ...base, gid: '2', feedname: 'steam_community_announcements', tags: [] },
    { ...base, gid: '3', feedname: 'pcgamer', tags: ['patchnotes'] },
    { ...base, gid: '4', feedname: 'steam_community_announcements', title: 'Hotfix 1.2' },
  ];
  const notes = filterPatchNotes(items, 730);
  assert.deepEqual(notes.map((n) => n.gid), ['1', '4']);
  assert.equal(notes[0].excerpt, 'Fixed a crash');
  assert.equal(notes[0].body, '**Fixed** a *crash*');
  assert.deepEqual(filterPatchNotes(items, 730, true).map((n) => n.gid), ['1', '2', '4']);
  assert.equal(filterPatchNotes(items, 730, true)[1].patch, false);
});

test('filterPatchNotes rejects promo titles, even with the patchnotes tag or in all-news mode', () => {
  const item = (gid: string, title: string, tags: string[] = []) => ({ gid, title, url: 'https://x', date: 1, contents: 'x', feedname: 'steam_community_announcements', tags });
  const items = [
    item('1', 'Winter Sale: 50% off', ['patchnotes']),
    item('2', 'Official Soundtrack out now'),
    item('3', 'Twitch Drops this weekend'),
    item('4', 'Season 12 Update'),
    item('5', 'Release Notes for 12/16/2026'),
    item('6', 'Community event recap'),
  ];
  assert.deepEqual(filterPatchNotes(items, 1).map((n) => n.gid), ['4', '5']);
  assert.deepEqual(filterPatchNotes(items, 1, true).map((n) => n.gid), ['4', '5', '6']);
});

test('channelSlug makes clean Discord channel names', () => {
  assert.equal(channelSlug('Counter-Strike 2'), 'counter-strike-2');
  assert.equal(channelSlug('GTA Online'), 'gta-online');
  assert.equal(channelSlug('VALORANT'), 'valorant');
  assert.equal(channelSlug('Pokémon™: Legends — Z-A!!'), 'pokemon-legends-z-a');
  assert.equal(channelSlug('!!!'), 'game');
  assert.ok(channelSlug('x '.repeat(80)).length <= 90);
});

test('bbcodeToMarkdown converts headings, lists, links and collects images', () => {
  const { markdown, images } = bbcodeToMarkdown(
    '[h2]Gameplay[/h2][list][*]Faster [b]reloads[/b][*]See [url="https://a.com/x" style="button"]notes[/url][/list]' +
      '[img src="{STEAM_CLAN_IMAGE}/123/abc.png"][/img][p]Bye[/p]{STEAM_CLAN_IMAGE}/123/def.jpg [previewyoutube=dQw4;full][/previewyoutube]',
  );
  assert.match(markdown, /^### Gameplay\n- Faster \*\*reloads\*\*\n- See \[notes\]\(https:\/\/a\.com\/x\)/);
  assert.match(markdown, /Bye/);
  assert.match(markdown, /https:\/\/youtu\.be\/dQw4/);
  assert.deepEqual(images, ['https://clan.akamai.steamstatic.com/images/123/abc.png', 'https://clan.akamai.steamstatic.com/images/123/def.jpg']);
});

test('splitText keeps chunks under the limit and caps the count', () => {
  const para = 'x'.repeat(900);
  const long = Array.from({ length: 20 }, () => para).join('\n\n');
  const parts = splitText(long, 3400, 3);
  assert.equal(parts.length, 3);
  assert.ok(parts.every((p) => p.length <= 3400));
  assert.ok(parts[2].endsWith('…'));
  assert.deepEqual(splitText('short', 3400, 3), ['short']);
});

test('updateCard: every part passes Discord limits, buttons only on the last', () => {
  const note = { ...samplePatch, body: Array.from({ length: 30 }, (_, k) => `### Section ${k}\n${'y'.repeat(500)}`).join('\n\n'), images: ['https://x.com/a.png'] };
  const parts = updateCard(note, 'Counter-Strike 2', 3);
  assert.equal(parts.length, 3);
  for (const p of parts) assert.deepEqual(validateMessage(p), []);
  assert.ok(!JSON.stringify(parts[0]).includes('Read full notes'));
  assert.ok(JSON.stringify(parts[2]).includes('Read full notes'));
  assert.ok(!JSON.stringify(parts).includes('custom_id'), 'hub posts are crossposted: link buttons only');
  assert.deepEqual(validateMessage(updateCard({ ...note, appId: null }, 'VALORANT')[0]), []);
});

test('updateCard: every part <= 3,500 text chars and <= 8 KB, one part when it fits', () => {
  const textChars = (m: any): number =>
    (m.components ?? []).reduce((n: number, c: any) => n + (c.type === 10 ? c.content.length : 0) + textChars(c), 0);
  for (const unit of ['a', 'é', '漢', '🎮']) {
    const note = { ...samplePatch, body: Array.from({ length: 40 }, (_, k) => `### S${k}\n${unit.repeat(400)}`).join('\n\n'), images: ['https://x.com/a.png'] };
    const parts = updateCard(note, 'Game', 3);
    assert.ok(parts.length <= 3);
    for (const p of parts) {
      assert.ok(textChars(p) <= PART_MAX_CHARS, `${unit}: ${textChars(p)} chars`);
      assert.ok(bytes(p) <= PART_MAX_BYTES, `${unit}: ${bytes(p)} bytes`);
      assert.deepEqual(validateMessage(p), []);
    }
  }
  assert.equal(updateCard(samplePatch, 'Counter-Strike 2', 3).length, 1);
});

test('updateEmbeds: classic embeds, up to 4 images sharing the article url, link button', () => {
  const note = { ...samplePatch, images: ['https://x.com/1.png', 'https://x.com/2.png', 'https://x.com/3.png', 'https://x.com/4.png', 'https://x.com/5.png'] };
  const [m] = updateEmbeds(note, 'Counter-Strike 2');
  const embeds = m.embeds as any[];
  assert.equal(m.flags & IS_COMPONENTS_V2, 0);
  assert.equal(embeds.length, 4);
  assert.ok(embeds.every((e) => e.url === note.url && e.image?.url));
  assert.ok(embeds[0].title && embeds[0].description);
  assert.equal((m.components[0] as any).components[0].url, note.url);
  assert.equal(updateEmbeds({ ...note, images: [], appId: null }, 'VALORANT')[0].embeds!.length, 1, 'no header art: text-only embed');
});

test('riotNotes reads the embedded page JSON', () => {
  const data = {
    props: { pageProps: { page: { blades: [{ fragmentId: 'news', items: [
      { title: 'VALORANT Patch Notes 13.11', action: { payload: { url: '/en-us/news/game-updates/x' } }, analytics: { contentId: 'c1', publishDate: '2026-12-01T14:00:00.000Z' }, description: { body: 'Warden buffs' }, media: { url: 'https://img/x.jpg' } },
    ] }] } } },
  };
  const [n] = riotNotes(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script>`, 'https://playvalorant.com');
  assert.equal(n.url, 'https://playvalorant.com/en-us/news/game-updates/x');
  assert.equal(n.gid, 'c1');
  assert.equal(n.date, Date.UTC(2026, 11, 1, 14) / 1000);
  assert.equal(n.body, 'Warden buffs');
  assert.deepEqual(riotNotes('<html></html>', 'https://x'), []);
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
