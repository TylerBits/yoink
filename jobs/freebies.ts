// 100%-off keep-forever giveaways (alerted) and temporary free weekends (snapshot only).
import { freebieCard } from '../shared/cards.ts';
import { fetchFreebies } from '../shared/freebies.ts';
import { hashOf } from '../shared/hash.ts';
import type { Alert } from '../shared/types.ts';
import { postAlerts, putSnapshot } from './worker-client.ts';

export async function runFreebies(): Promise<number> {
  const all = await fetchFreebies();
  if (!all) {
    console.warn('freebies: GamerPower unavailable, keeping previous snapshot');
    return -1;
  }
  const keep = all.filter((f) => f.kind === 'keep');
  await putSnapshot('freebies.json', { keep, temporary: all.filter((f) => f.kind === 'temporary') });
  const alerts: Alert[] = await Promise.all(
    keep.map(async (f) => ({
      feed: 'freebies' as const,
      key: `free:${f.id}`,
      hash: await hashOf(f.id),
      hub: true,
      thread: `FREE: ${f.title}`,
      message: freebieCard(f),
    })),
  );
  await postAlerts(alerts);
  console.log(`freebies: ${keep.length} keep-forever, ${all.length - keep.length} temporary`);
  return keep.length;
}
