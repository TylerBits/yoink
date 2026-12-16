// Official game updates: Steam announcements for tracked + hub-followed apps, plus curated non-Steam feeds.
// Hot games are checked every hourly run, the long tail every 6 hours, so there is no hard cap on apps.
import { patchCard, updateCard, updateEmbeds } from '../shared/cards.ts';
import { hashOf } from '../shared/hash.ts';
import { SOURCES } from '../shared/sources.ts';
import { fetchPatchNotes } from '../shared/steam.ts';
import type { Alert, PatchNote, TrackedState } from '../shared/types.ts';
import { pool, postAlerts } from './worker-client.ts';

const FRESH_SECONDS = 48 * 3600; // older notes never alert, so newly tracked games don't flood
const HOT_TOP_USERS = 100; // ponytail: top-N by trackers + every hub-followed game are hot; tune if Steam calls/day grow
const COLD_EVERY_HOURS = 6; // ponytail: long tail polled every 6 h; still well inside FRESH_SECONDS
const HUB_PARTS = 3;

/** Hot apps every run; cold apps once every COLD_EVERY_HOURS runs, spread evenly by app id. */
export function isDue(appId: number, hot: boolean, hour: number): boolean {
  return hot || appId % COLD_EVERY_HOURS === hour % COLD_EVERY_HOURS;
}

interface Target {
  appId: number;
  name: string;
  hub: boolean; // has a hub channel: all official news, not just patch notes
  hot: boolean;
}

export function targets(tracked: TrackedState, hour: number): Target[] {
  const byId = new Map<number, Target>();
  tracked.apps
    .filter((a) => a.patch)
    .sort((a, b) => b.users - a.users)
    .forEach((a, rank) => byId.set(a.app_id, { appId: a.app_id, name: a.name ?? `App ${a.app_id}`, hub: false, hot: rank < HOT_TOP_USERS }));
  for (const h of tracked.hub ?? []) {
    if (h.app_id === null) continue;
    const t = byId.get(h.app_id);
    byId.set(h.app_id, { appId: h.app_id, name: t?.name ?? h.name, hub: true, hot: t?.hot || h.followers > 0 });
  }
  return [...byId.values()].filter((t) => isDue(t.appId, t.hot, hour));
}

async function alertFor(note: PatchNote, name: string, gameKey: string, hub: boolean, legacy = false): Promise<Alert> {
  return {
    feed: 'patches',
    key: `patch:${note.appId ?? gameKey}`, // Steam keeps the pre-hub key, so no repeat alerts after deploy
    hash: await hashOf(note.gid),
    appId: note.appId ?? undefined,
    gameKey,
    hubOnly: !note.appId || !note.patch, // non-patch news and non-Steam games go to the hub only
    thread: `${name}: ${note.title}`,
    message: patchCard(note, name),
    ...(hub ? { hubParts: legacy ? updateEmbeds(note, name) : updateCard(note, name, HUB_PARTS) } : {}),
  };
}

export async function runPatches(tracked: TrackedState): Promise<number> {
  const due = targets(tracked, new Date().getUTCHours());
  const cutoff = Date.now() / 1000 - FRESH_SECONDS;
  const fresh = (n: PatchNote | undefined) => (n && n.date >= cutoff ? n : null);
  const legacy = !!tracked.hubUseLegacyEmbeds;

  const steam = await pool(due, 4, async (t) => { // <= 4 in flight; steam.ts backs off on 429
    try {
      const note = fresh((await fetchPatchNotes(t.appId, 5, t.hub))[0]);
      return note ? alertFor(note, t.name, `steam:${t.appId}`, t.hub, legacy) : null;
    } catch (e) {
      console.warn(`patches: ${t.appId} ${(e as Error).message}`);
      return null;
    }
  });

  // Curated feeds only when someone follows them: no hub channel, no request.
  const followed = (tracked.hub ?? []).filter((h) => SOURCES[h.game_key]);
  const curated = await pool(followed, 4, async (h) => {
    try {
      const note = fresh((await SOURCES[h.game_key].fetch())[0]);
      return note ? alertFor(note, SOURCES[h.game_key].name, h.game_key, true, legacy) : null;
    } catch (e) {
      console.warn(`patches: ${h.game_key} ${(e as Error).message}`);
      return null;
    }
  });

  const alerts = [...steam, ...curated].filter((a): a is Alert => !!a);
  await postAlerts(alerts);
  const hot = due.filter((t) => t.hot).length;
  console.log(`patches: checked ${due.length} Steam apps (${hot} hot, ${due.length - hot} cold) + ${followed.length} curated, ${alerts.length} fresh`);
  return alerts.length;
}
