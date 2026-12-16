// Official Steam patch notes (steam_community_announcements + patchnotes tag) for owned / tracked apps.
import { patchCard } from '../shared/cards.ts';
import { hashOf } from '../shared/hash.ts';
import { fetchPatchNotes } from '../shared/steam.ts';
import type { Alert, TrackedState } from '../shared/types.ts';
import { pool, postAlerts } from './worker-client.ts';

const MAX_APPS = 300; // ponytail: most-tracked first; raise or rotate if tracked apps grow past this
const FRESH_SECONDS = 48 * 3600; // older notes never alert, so newly tracked games don't flood

export async function runPatches(tracked: TrackedState): Promise<number> {
  const apps = tracked.apps.filter((a) => a.patch).sort((a, b) => b.users - a.users).slice(0, MAX_APPS);
  const cutoff = Date.now() / 1000 - FRESH_SECONDS;
  const latest = await pool(apps, 4, async (app) => {
    try {
      const [note] = await fetchPatchNotes(app.app_id, 5);
      return note && note.date >= cutoff ? { app, note } : null;
    } catch (e) {
      console.warn(`patches: ${app.app_id} ${(e as Error).message}`);
      return null;
    }
  });
  const alerts: Alert[] = [];
  for (const hit of latest) {
    if (!hit) continue;
    const name = hit.app.name ?? `App ${hit.app.app_id}`;
    alerts.push({
      feed: 'patches',
      key: `patch:${hit.app.app_id}`,
      hash: await hashOf(hit.note.gid),
      appId: hit.app.app_id,
      thread: `${name}: ${hit.note.title}`,
      message: patchCard(hit.note, name),
    });
  }
  await postAlerts(alerts);
  console.log(`patches: checked ${apps.length} apps, ${alerts.length} fresh patch notes`);
  return alerts.length;
}
