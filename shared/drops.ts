// Twitch drop campaigns via dropsalerts.com (third party; Twitch has no public list API).
// Isolated here so upstream changes only break this adapter: callers get null and keep the last snapshot.
import { duration, normalizeName } from './format.ts';
import type { Drop, DropReward } from './types.ts';

const DROPS_URL = 'https://dropsalerts.com/api/twitch/drops';

/** Steam name → Twitch category name, where they differ. */
export const ALIASES: Record<string, string> = {
  "Tom Clancy's Rainbow Six Siege": 'Rainbow Six Siege',
  "Tom Clancy's Rainbow Six Siege X": 'Rainbow Six Siege',
  'PUBG: BATTLEGROUNDS': 'PUBG: Battlegrounds',
};

/** Normalized names an owned Steam game matches on Twitch. */
export function dropKeys(steamName: string): string[] {
  const keys = [normalizeName(steamName)];
  if (ALIASES[steamName]) keys.push(normalizeName(ALIASES[steamName]));
  return keys;
}

function requirement(drop: any): string {
  const subs = drop.requiredSubs ?? 0;
  if (subs) return `Gift/buy ${subs} sub${subs > 1 ? 's' : ''}`;
  const minutes = drop.requiredMinutesWatched ?? 0;
  return minutes ? `Watch ${duration(minutes)}` : '';
}

function rewards(campaign: any): DropReward[] {
  const out: DropReward[] = [];
  const seen = new Set<string>();
  const drops = [...(campaign.timeBasedDrops ?? [])].sort(
    (a, b) => (a.requiredSubs ?? 0) - (b.requiredSubs ?? 0) || (a.requiredMinutesWatched ?? 0) - (b.requiredMinutesWatched ?? 0),
  );
  for (const drop of drops) {
    for (const edge of drop.benefitEdges ?? []) {
      const b = edge.benefit ?? {};
      const r = {
        name: String(b.name || drop.name || 'Reward').trim(),
        image: b.imageAssetURL || '',
        requirement: requirement(drop),
        minutes: drop.requiredMinutesWatched ?? 0,
      };
      const id = `${r.name}|${r.requirement}`;
      if (!seen.has(id)) out.push(r), seen.add(id);
    }
  }
  return out;
}

/** Active, unexpired campaigns, soonest ending first. */
export function normalizeCampaigns(groups: any[], now = new Date()): Drop[] {
  const out: Drop[] = [];
  for (const g of groups) {
    for (const c of g.rewards ?? []) {
      if (c.status !== 'ACTIVE' || !c.endAt || new Date(c.endAt) <= now) continue;
      const allow = c.allow ?? {};
      out.push({
        id: String(c.id),
        platform: 'twitch',
        game: g.gameDisplayName ?? '',
        name: c.name || 'Twitch Drops',
        endsAt: c.endAt,
        detailsUrl: c.detailsURL ?? null,
        linkUrl: c.accountLinkURL ?? null,
        channels: (allow.isEnabled ? allow.channels ?? [] : []).map((ch: any) => ({
          name: ch.displayName,
          url: `https://www.twitch.tv/${ch.name}`,
        })),
        rewards: rewards(c),
      });
    }
  }
  return out.sort((a, b) => Date.parse(a.endsAt) - Date.parse(b.endsAt));
}

/** null when rate limited or down: callers serve the previous snapshot (stale-while-revalidate). */
export async function fetchTwitchDrops(apiKey = ''): Promise<Drop[] | null> {
  try {
    const res = await fetch(DROPS_URL, { headers: { 'User-Agent': 'Yoink/1.0', ...(apiKey ? { 'X-API-Key': apiKey } : {}) } });
    if (!res.ok) return null;
    if (apiKey && res.headers.get('x-api-key-status') === 'invalid') throw new Error('DROPSALERTS_API_KEY rejected');
    return normalizeCampaigns(((await res.json()) as any).games ?? []);
  } catch (e) {
    if (e instanceof Error && e.message.includes('rejected')) throw e;
    return null;
  }
}
