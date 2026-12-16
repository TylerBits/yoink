// Twitch drops for games Yoink users own. If the upstream feed fails, the last snapshot stays (stale-while-revalidate).
import { dropCard } from '../shared/cards.ts';
import { dropKeys, fetchTwitchDrops } from '../shared/drops.ts';
import { normalizeName } from '../shared/format.ts';
import { hashOf } from '../shared/hash.ts';
import type { Alert, TrackedApp, TrackedState } from '../shared/types.ts';
import { postAlerts, putSnapshot } from './worker-client.ts';

/** Always worth a Hub post, even before Yoink has users who own them. */
export const TOP_DROP_GAMES = new Set(
  [
    'Rust', 'Warframe', 'Sea of Thieves', 'Escape from Tarkov', 'Path of Exile', 'Path of Exile 2', 'Overwatch 2',
    'Rainbow Six Siege', 'Dead by Daylight', 'War Thunder', 'Apex Legends', 'Valorant', 'Destiny 2', 'World of Warcraft', 'Minecraft',
  ].map(normalizeName),
);

/** Major drop: 3+ linked owners; while Yoink is small (<10 linked users) any owner; or a curated top-15 game. */
export function isHubDrop(game: string, owners: number, linkedUsers: number): boolean {
  return owners >= 3 || (linkedUsers < 10 && owners >= 1) || TOP_DROP_GAMES.has(normalizeName(game));
}

export async function runDrops(tracked: TrackedState): Promise<number> {
  const drops = await fetchTwitchDrops(process.env.DROPSALERTS_API_KEY ?? '');
  if (!drops) {
    console.warn('drops: upstream unavailable, keeping previous snapshot');
    return -1;
  }
  await putSnapshot('drops.json', drops);

  const byName = new Map<string, TrackedApp>();
  for (const app of tracked.apps) if (app.name) for (const k of dropKeys(app.name)) byName.set(k, app);

  const alerts: Alert[] = [];
  for (const drop of drops) {
    const app = byName.get(normalizeName(drop.game));
    const hub = isHubDrop(drop.game, app?.users ?? 0, tracked.linkedUsers);
    if (!app && !hub) continue;
    alerts.push({
      feed: 'drops',
      key: `drop:${drop.id}`,
      hash: await hashOf(drop.rewards.map((r) => r.name)), // end-date extensions don't re-alert
      appId: app?.app_id,
      hub,
      hubOnly: !app,
      thread: `${drop.game}: ${drop.name}`,
      message: dropCard(drop),
    });
  }
  await postAlerts(alerts);
  console.log(`drops: ${drops.length} live campaigns, ${alerts.length} for owned or top games`);
  return drops.length;
}
