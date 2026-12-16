// 100%-off giveaways from GamerPower: full PC games on Steam, Epic Games Store and GOG only.
import { normalizeName } from './format.ts';
import type { Freebie } from './types.ts';

const URL_ = 'https://www.gamerpower.com/api/filter?platform=epic-games-store.steam.gog&type=game';
const TEMPORARY = /free\s*weekend|play\s*for\s*free|free\s*to\s*play\s*(this|for|until)|weekend/i;
const PC_STORES = /\b(steam|epic games store|gog)\b/i;
const EXCLUDED = /android|ios|itch\.?io|mobile|xbox|playstation|ps[45]|switch|beta|dlc|loot/i;

export const MIN_POSITIVE = 0.75;
export const MIN_REVIEWS = 250;

export interface GamerPowerItem {
  id: number;
  title: string;
  worth: string;
  image: string;
  description: string;
  instructions?: string;
  open_giveaway_url: string;
  type: string;
  platforms: string;
  end_date: string;
  status: string;
}

/** Full PC games on Steam/Epic/GOG; keep-forever vs temporary free weekends. null = excluded. */
export function classifyFreebie(g: GamerPowerItem): Freebie | null {
  if (g.type !== 'Game' || g.status !== 'Active') return null;
  if (!PC_STORES.test(g.platforms) || EXCLUDED.test(g.platforms)) return null;
  const end = g.end_date && g.end_date !== 'N/A' ? `${g.end_date.replace(' ', 'T')}Z` : null; // ponytail: GamerPower dates assumed UTC
  return {
    id: g.id,
    title: g.title.replace(/\s*\((Epic Games|Steam|GOG)[^)]*\)\s*Giveaway$/i, '').replace(/\s*Giveaway$/i, ''),
    kind: TEMPORARY.test(`${g.title} ${g.description}`) ? 'temporary' : 'keep',
    platforms: g.platforms,
    worth: g.worth && g.worth !== 'N/A' ? g.worth : null,
    image: g.image,
    url: g.open_giveaway_url,
    endsAt: end,
  };
}

export const isSteamFreebie = (f: Freebie) => /\bsteam\b/i.test(f.platforms);

/** Steam AppID from a store URL anywhere in the giveaway text. */
export function steamAppIdFrom(...texts: (string | undefined)[]): number | null {
  for (const t of texts) {
    const m = t?.match(/store\.steampowered\.com\/app\/(\d+)/);
    if (m) return Number(m[1]);
  }
  return null;
}

export function passesReviews(positive: number, total: number): boolean {
  return total >= MIN_REVIEWS && positive / total >= MIN_POSITIVE;
}

/** Steam review summary, cached per AppID for the run. */
const reviewCache = new Map<number, Promise<{ positive: number; total: number } | null>>();
export function steamReviews(appId: number): Promise<{ positive: number; total: number } | null> {
  if (!reviewCache.has(appId)) {
    reviewCache.set(
      appId,
      fetch(`https://store.steampowered.com/appreviews/${appId}?json=1&language=all&purchase_type=all&num_per_page=0`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: any) => (d?.query_summary ? { positive: d.query_summary.total_positive ?? 0, total: d.query_summary.total_reviews ?? 0 } : null))
        .catch(() => null),
    );
  }
  return reviewCache.get(appId)!;
}

/** AppID by exact (normalized) title when the giveaway has no store link. */
async function findSteamAppId(title: string): Promise<number | null> {
  const res = await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&l=english&cc=US`).catch(() => null);
  const items: { id: number; name: string }[] = res?.ok ? ((await res.json()) as any).items ?? [] : [];
  return items.find((i) => normalizeName(i.name) === normalizeName(title))?.id ?? null;
}

/** Steam freebies must be well reviewed (>=75% of >=250); Epic and GOG are exempt. */
async function qualityOk(f: Freebie, raw: GamerPowerItem): Promise<boolean> {
  if (!isSteamFreebie(f)) return true;
  const appId = steamAppIdFrom(raw.open_giveaway_url, raw.description, raw.instructions) ?? (await findSteamAppId(f.title));
  if (!appId) return false;
  const r = await steamReviews(appId);
  return !!r && passesReviews(r.positive, r.total);
}

export async function fetchFreebies(): Promise<Freebie[] | null> {
  const res = await fetch(URL_, { headers: { 'User-Agent': 'Yoink/1.0' } }).catch(() => null);
  if (!res?.ok) return null;
  const data = await res.json();
  // GamerPower returns an object, not an array, when nothing matches.
  if (!Array.isArray(data)) return [];
  const out: Freebie[] = [];
  for (const raw of data as GamerPowerItem[]) {
    const f = classifyFreebie(raw);
    if (f && (await qualityOk(f, raw))) out.push(f);
  }
  return out;
}
