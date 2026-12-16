import { plainText, truncate } from './format.ts';
import type { PatchNote } from './types.ts';

const API = 'https://api.steampowered.com';
const STORE = 'https://store.steampowered.com';

export interface OwnedGame {
  appid: number;
  name?: string;
}

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: { 'User-Agent': 'Yoink/1.0' } });
  // The URL may carry the API key, so it is never put in the error.
  if (!res.ok) throw new Error(`Steam request failed (${res.status}) ${new URL(url).pathname}`);
  return res.json();
}

/** SteamID64, /profiles/<id> URL, /id/<vanity> URL, or bare vanity name. */
export async function resolveSteamId(input: string, key: string): Promise<string | null> {
  const s = input.trim();
  const id = s.match(/(?:^|profiles\/)(\d{17})(?:\/|$)/);
  if (id) return id[1];
  const vanity = s.match(/(?:id\/)?([A-Za-z0-9_-]{2,32})\/?$/)?.[1];
  if (!vanity) return null;
  const data = await getJson(`${API}/ISteamUser/ResolveVanityURL/v1/?key=${key}&vanityurl=${encodeURIComponent(vanity)}`);
  return data?.response?.success === 1 ? data.response.steamid : null;
}

/** Empty when "Game details" is private. */
export async function fetchOwned(steamId: string, key: string): Promise<OwnedGame[]> {
  const data = await getJson(
    `${API}/IPlayerService/GetOwnedGames/v1/?key=${key}&steamid=${steamId}&include_appinfo=1&include_played_free_games=1`,
  );
  return data?.response?.games ?? [];
}

/** Empty when the wishlist is private (or empty). */
export async function fetchWishlist(steamId: string): Promise<number[]> {
  const data = await getJson(`${API}/IWishlistService/GetWishlist/v1/?steamid=${steamId}`);
  return (data?.response?.items ?? []).map((i: { appid: number }) => i.appid);
}

export type Privacy = 'public' | 'partial' | 'private';

/** Steam hides private data by returning nothing, so emptiness is the only signal. */
export function privacyStatus(owned: number, wishlist: number): Privacy {
  if (!owned && !wishlist) return 'private';
  return owned && wishlist ? 'public' : 'partial';
}

/** App names for IDs (wishlists only return IDs). One call per 100 apps. */
export async function fetchAppNames(appIds: number[], cc = 'US'): Promise<Map<number, string>> {
  const names = new Map<number, string>();
  for (let i = 0; i < appIds.length; i += 100) {
    const input = {
      ids: appIds.slice(i, i + 100).map((appid) => ({ appid })),
      context: { language: 'english', country_code: cc },
    };
    const data = await getJson(`${API}/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`);
    for (const item of data?.response?.store_items ?? []) if (item.name) names.set(item.appid, item.name);
  }
  return names;
}

export async function searchApps(term: string, cc = 'US'): Promise<{ id: number; name: string }[]> {
  if (!term.trim()) return [];
  const data = await getJson(`${STORE}/api/storesearch/?term=${encodeURIComponent(term)}&l=english&cc=${cc}`);
  return (data?.items ?? []).filter((i: any) => i.type === 'app').map((i: any) => ({ id: i.id, name: i.name }));
}

interface NewsItem {
  gid: string;
  title: string;
  url: string;
  date: number;
  feedname: string;
  tags?: string[];
  contents: string;
}

/** Official developer patch notes only: no third-party press feeds. */
export function filterPatchNotes(items: NewsItem[], appId: number): PatchNote[] {
  return items
    .filter((i) => i.feedname === 'steam_community_announcements' && (i.tags ?? []).includes('patchnotes'))
    .map((i) => ({
      gid: i.gid,
      appId,
      title: i.title,
      url: i.url,
      date: i.date,
      excerpt: truncate(plainText(i.contents), 400),
    }));
}

export async function fetchPatchNotes(appId: number, count = 10): Promise<PatchNote[]> {
  const data = await getJson(
    `${API}/ISteamNews/GetNewsForApp/v2/?appid=${appId}&count=${count}&maxlength=1200&feeds=steam_community_announcements&tags=patchnotes`,
  );
  return filterPatchNotes(data?.appnews?.newsitems ?? [], appId);
}
