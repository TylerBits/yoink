// IsThereAnyDeal v3: official-store prices and historical lows per region.
// Deal URLs are used exactly as ITAD returns them (never rewritten or stripped).
// Direct Impact/CJ/Partnerize feeds can be added as another source that returns the same `Deal` shape.
import type { Badge, Deal } from './types.ts';

const ITAD = 'https://api.isthereanydeal.com';
const STEAM_SHOP_ID = 61;

/** Authorized official stores only. Keyshops never appear in public cards. */
export const OFFICIAL_SHOPS = new Set(['Steam', 'GOG', 'Humble Store', 'Fanatical', 'GreenManGaming', 'Green Man Gaming']);

interface Price {
  amount: number;
  currency: string;
}
export interface ItadEntry {
  id: string;
  historyLow?: { all?: Price | null } | null;
  deals?: {
    shop: { id: number; name: string };
    price: Price;
    regular?: Price;
    cut: number;
    voucher?: string | null;
    flag?: string | null; // N = new historical low, H = historical low, S = store low
    timestamp?: string;
    expiry?: string | null;
    url: string;
  }[];
}

async function post(path: string, params: Record<string, string>, body: unknown): Promise<any> {
  const res = await fetch(`${ITAD}${path}?${new URLSearchParams(params)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`ITAD ${path} failed (${res.status})`); // no URL: it holds the key
  return res.json();
}

/** Steam app ID → ITAD game ID, 200 per call. */
export async function itadIds(appIds: number[], key: string): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  for (let i = 0; i < appIds.length; i += 200) {
    const data: Record<string, string | null> = await post(
      `/lookup/id/shop/${STEAM_SHOP_ID}/v1`,
      { key },
      appIds.slice(i, i + 200).map((id) => `app/${id}`),
    );
    for (const [shopId, gameId] of Object.entries(data)) if (gameId) out.set(Number(shopId.slice(4)), gameId);
  }
  return out;
}

export async function itadPrices(gameIds: string[], country: string, key: string): Promise<ItadEntry[]> {
  const out: ItadEntry[] = [];
  for (let i = 0; i < gameIds.length; i += 200) {
    out.push(...(await post('/games/prices/v3', { key, country, vouchers: 'true' }, gameIds.slice(i, i + 200))));
  }
  return out;
}

/** Never badges across currencies, so a localized Steam price can't fake a "lowest" claim. */
export function dealBadge(price: Price, flag: string | null | undefined, low: Price | null | undefined): Badge | null {
  if (!low || low.currency !== price.currency) return null;
  if (flag === 'N' || price.amount < low.amount - 0.005) return 'NEW HISTORICAL LOW';
  if (flag === 'H' || price.amount <= low.amount + 0.005) return 'MATCHES HISTORICAL LOW';
  if (price.amount <= low.amount * 1.1) return 'NEAR LOW';
  return null;
}

/** Cheapest official-store offer, benchmarked against Steam. */
export function pickDeal(entry: ItadEntry, appId: number, name: string, region: string): Deal | null {
  const offers = (entry.deals ?? []).filter((d) => OFFICIAL_SHOPS.has(d.shop.name) && d.price.amount > 0);
  if (!offers.length) return null;
  const steam = offers.find((d) => d.shop.name === 'Steam');
  const best = offers.reduce((a, b) => (b.price.amount < a.price.amount ? b : a));
  const low = entry.historyLow?.all ?? null;
  return {
    appId,
    name,
    region,
    shop: best.shop.name,
    url: best.url,
    price: best.price.amount,
    regular: best.regular?.amount ?? null,
    cut: best.cut,
    currency: best.price.currency,
    low: low && low.currency === best.price.currency ? low.amount : null,
    steamPrice: steam && steam.price.currency === best.price.currency ? steam.price.amount : null,
    badge: best.cut > 0 ? dealBadge(best.price, best.flag, low) : null,
    voucher: best.voucher || null,
    since: best.timestamp ?? null,
    expiry: best.expiry ?? null,
  };
}

/** Live lookup for one app (used by /deal when the snapshot has nothing). */
export async function lookupDeal(appId: number, name: string, region: string, key: string): Promise<Deal | null> {
  const id = (await itadIds([appId], key)).get(appId);
  if (!id) return null;
  const [entry] = await itadPrices([id], region, key);
  return entry ? pickDeal(entry, appId, name, region) : null;
}
