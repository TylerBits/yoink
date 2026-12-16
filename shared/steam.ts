import { bbcodeToMarkdown, plainText, truncate } from './format.ts';
import type { PatchNote } from './types.ts';

const API = 'https://api.steampowered.com';
const STORE = 'https://store.steampowered.com';

export interface OwnedGame {
  appid: number;
  name?: string;
}

async function getJson(url: string, attempt = 0): Promise<any> {
  const res = await fetch(url, { headers: { 'User-Agent': 'Yoink/1.0' }, signal: AbortSignal.timeout(10_000) });
  // Shared CI IPs get throttled: honour Retry-After, else back off 2 s, 4 s, 8 s.
  if (res.status === 429 && attempt < 3) {
    const wait = Number(res.headers.get('retry-after')) || 2 ** (attempt + 1);
    await new Promise((r) => setTimeout(r, Math.min(wait, 30) * 1000));
    return getJson(url, attempt + 1);
  }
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

// ponytail: title heuristics, because big live games often skip the patchnotes tag; tune the word lists if they misfire
const PATCH_TITLE = /\b(update|patch|hotfix|changelog|release notes|season\s+\d+|chapter\s+\d+)\b/i;
const PROMO_TITLE = /\b(merch|soundtrack|sale|discount|bundle|giveaway|contest|livestream|twitch drops|art spotlight|cosplay)\b/i;

/** Official developer announcements only (no third-party press feeds). `all` keeps non-patch news too, for hub-followed games. */
export function filterPatchNotes(items: NewsItem[], appId: number, all = false): PatchNote[] {
  return items
    .filter((i) => i.feedname === 'steam_community_announcements' && !PROMO_TITLE.test(i.title))
    .map((i) => {
      const { markdown, images } = bbcodeToMarkdown(i.contents);
      return {
        gid: i.gid,
        appId,
        title: i.title,
        url: i.url,
        date: i.date,
        excerpt: truncate(plainText(i.contents), 400),
        body: markdown,
        images,
        patch: (i.tags ?? []).includes('patchnotes') || PATCH_TITLE.test(i.title),
      };
    })
    .filter((n) => all || n.patch);
}

/** One call: the latest few official announcements with full bodies (maxlength=0). */
export async function fetchPatchNotes(appId: number, count = 5, all = false): Promise<PatchNote[]> {
  const data = await getJson(
    `${API}/ISteamNews/GetNewsForApp/v2/?appid=${appId}&count=${count}&maxlength=0&feeds=steam_community_announcements`,
  );
  return filterPatchNotes(data?.appnews?.newsitems ?? [], appId, all);
}
