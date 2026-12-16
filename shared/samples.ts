// Sample data for the web preview and payload tests. Clearly fictional prices; real public Steam/Twitch art.
import { dealCard, dropCard, freebieCard, patchCard, privacyCard } from './cards.ts';
import type { Message } from './components.ts';
import type { Deal, Drop, Freebie, PatchNote } from './types.ts';

// Fixed epoch, so `npm run build:web` writes the same web/samples.json every time (no git churn per deploy).
const SAMPLE_NOW = Date.UTC(2026, 11, 17, 12); // ponytail: preview shows these as past dates after 2026-12; bump when it looks stale
const inDays = (d: number) => new Date(SAMPLE_NOW + d * 86_400_000).toISOString();
const REWARD = 'https://static-cdn.jtvnw.net/twitch-quests-assets/REWARD/8a100e4a-41f3-4142-90fc-b4090139734d.png';

export const sampleDeal: Deal = {
  appId: 1086940,
  name: "Baldur's Gate 3",
  region: 'US',
  shop: 'Fanatical',
  url: 'https://www.fanatical.com/',
  price: 41.99,
  regular: 59.99,
  cut: 30,
  currency: 'USD',
  low: 41.99,
  steamPrice: 47.99,
  badge: 'NEW HISTORICAL LOW',
  voucher: null,
  since: '2026-12-01T00:00:00Z',
  expiry: inDays(3),
};

export const sampleDrop: Drop = {
  id: 'sample',
  platform: 'twitch',
  game: 'Rust',
  name: 'Rust Drops Round 42',
  endsAt: inDays(5),
  detailsUrl: 'https://www.twitch.tv/drops/campaigns',
  linkUrl: 'https://www.twitch.tv/settings/connections',
  channels: [],
  rewards: [
    { name: 'Garage Door', image: REWARD, requirement: 'Watch 1h', minutes: 60 },
    { name: 'Metal Facemask', image: REWARD, requirement: 'Watch 2h', minutes: 120 },
    { name: 'Sleeping Bag', image: REWARD, requirement: 'Watch 3h', minutes: 180 },
    { name: 'Rifle Skin', image: REWARD, requirement: 'Watch 4h', minutes: 240 },
  ],
};

export const samplePatch: PatchNote = {
  gid: '1',
  appId: 730,
  title: 'Release Notes for 12/16/2026',
  url: 'https://store.steampowered.com/news/app/730',
  date: Math.floor(SAMPLE_NOW / 1000) - 3600,
  excerpt: '[MAPS] Fixed a boost spot on Mirage. [GAMEPLAY] Reduced the movement inaccuracy of the M4A1-S. [MISC] Various stability fixes.',
  body: '### MAPS\n- Fixed a boost spot on Mirage.\n\n### GAMEPLAY\n- Reduced the movement inaccuracy of the M4A1-S.\n\n### MISC\n- Various stability fixes.',
  images: [],
  patch: true,
};

export const sampleFreebie: Freebie = {
  id: 1,
  title: 'Sample Indie Game',
  kind: 'keep',
  platforms: 'Epic Games Store',
  worth: '$19.99',
  image: 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1145360/header.jpg',
  url: 'https://www.gamerpower.com/',
  endsAt: inDays(6),
};

export function sampleMessages(): Record<string, Message> {
  return {
    deal: dealCard(sampleDeal),
    drop: dropCard(sampleDrop),
    patch: patchCard(samplePatch, 'Counter-Strike 2'),
    freebie: freebieCard(sampleFreebie),
    privacy: privacyCard('76561197960287930', false),
  };
}
