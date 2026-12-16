// Official update feeds for big non-Steam games: one plain JSON/HTML request each, no headless browser.
// Keys are game_keys (hub_channels.game_key). Steam games use `steam:<appid>` and need no entry here.
import { bbcodeToMarkdown, truncate } from './format.ts';
import type { PatchNote } from './types.ts';

const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; Yoink/1.0)' };

async function get(url: string, kind: 'json' | 'text'): Promise<any> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
  return kind === 'json' ? res.json() : res.text();
}

const note = (n: Omit<PatchNote, 'excerpt' | 'body' | 'images' | 'patch' | 'appId'> & { html: string }): PatchNote => {
  const { markdown, images } = bbcodeToMarkdown(n.html);
  return { gid: n.gid, appId: null, title: n.title, url: n.url, date: n.date, image: n.image, excerpt: truncate(markdown, 400), body: markdown, images, patch: true };
};

// ---------- Mojang launcher feed (Minecraft) ----------

const MOJANG = 'https://launchercontent.mojang.com/v2';

/** Newest release only (snapshots, RCs and betas skipped): list + one body request. */
async function mojang(feed: 'javaPatchNotes' | 'bedrockPatchNotes'): Promise<PatchNote[]> {
  const { entries } = await get(`${MOJANG}/${feed}.json`, 'json');
  // ponytail: releases only; add snapshot/beta keys if servers ask for them
  const e = (entries as any[]).find((x) => x.type === 'release' || x.patchNoteType === 'retail');
  if (!e) return [];
  const full = await get(`${MOJANG}/${e.contentPath}`, 'json');
  return [
    note({
      gid: e.id,
      title: e.title,
      url: 'https://www.minecraft.net/en-us/articles',
      date: Math.floor(Date.parse(e.date) / 1000),
      image: e.image?.url ? `${MOJANG}${e.image.url}` : undefined,
      html: full.body ?? e.shortText ?? '',
    }),
  ];
}

// ---------- Riot sites (Valorant, League of Legends): page JSON embedded as __NEXT_DATA__ ----------

export function riotNotes(html: string, base: string): PatchNote[] {
  const raw = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!raw) return [];
  const blades: any[] = JSON.parse(raw)?.props?.pageProps?.page?.blades ?? [];
  const items: any[] = blades.find((b) => b.fragmentId === 'news')?.items ?? [];
  return items.slice(0, 3).flatMap((i) => {
    const href = i.action?.payload?.url;
    const date = Date.parse(i.analytics?.publishDate ?? i.publishedAt ?? '');
    if (!href || !i.title || Number.isNaN(date)) return [];
    return [
      note({
        gid: i.analytics?.contentId ?? href,
        title: i.title,
        url: href.startsWith('http') ? href : `${base}${href}`,
        date: Math.floor(date / 1000),
        image: i.media?.url,
        html: i.description?.body ?? '',
      }),
    ];
  });
}

const riot = (base: string) => async () => riotNotes(await get(`${base}/en-us/news/tags/patch-notes/`, 'text'), base);

// ---------- registry ----------

export interface Source {
  name: string;
  fetch: () => Promise<PatchNote[]>;
}

export const SOURCES: Record<string, Source> = {
  'mc:java': { name: 'Minecraft: Java Edition', fetch: () => mojang('javaPatchNotes') },
  'mc:bedrock': { name: 'Minecraft: Bedrock Edition', fetch: () => mojang('bedrockPatchNotes') },
  'riot:valorant': { name: 'VALORANT', fetch: riot('https://playvalorant.com') },
  'riot:lol': { name: 'League of Legends', fetch: riot('https://www.leagueoflegends.com') },
};

/** Steam games people search for by another name. Rockstar posts GTA Online events to GTA V Enhanced's Steam news. */
const ALIASES: Record<string, string> = { 'steam:3240220': 'GTA Online' };

export const sourceName = (key: string): string | undefined => SOURCES[key]?.name ?? ALIASES[key];

/** Curated games whose name matches the autocomplete term. */
export function searchSources(term: string): { key: string; name: string }[] {
  const t = term.toLowerCase();
  return [...Object.entries(SOURCES).map(([key, s]) => [key, s.name] as const), ...Object.entries(ALIASES)]
    .filter(([k, name]) => name.toLowerCase().includes(t) || k.includes(t))
    .map(([key, name]) => ({ key, name }));
}
