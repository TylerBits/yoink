// Talks to the Worker's /sync endpoints with the shared bearer secret.
import type { Alert, TrackedState } from '../shared/types.ts';

const base = () => process.env.WORKER_URL?.replace(/\/$/, '') ?? '';
const auth = () => ({ Authorization: `Bearer ${process.env.WORKER_SYNC_SECRET ?? ''}` });
export const dryRun = () => process.argv.includes('--dry-run');

async function call(path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`${base()}${path}`, { ...init, headers: { ...auth(), 'Content-Type': 'application/json', ...init.headers } });
  if (!res.ok) throw new Error(`Worker ${path} failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

export const getTracked = (): Promise<TrackedState> => call('/sync/tracked');

export async function putSnapshot(name: string, data: unknown): Promise<void> {
  if (dryRun()) return console.log(`[dry-run] snapshot ${name}: ${JSON.stringify(data).length} bytes`);
  await call(`/sync/snapshot/${name}`, { method: 'PUT', body: JSON.stringify({ updatedAt: new Date().toISOString(), data }) });
}

/** Sent 25 at a time; the Worker hash-diffs and fans out. */
export async function postAlerts(alerts: Alert[]): Promise<void> {
  if (dryRun()) {
    for (const a of alerts) console.log(`[dry-run] ${a.feed} ${a.key} ${a.hash}`);
    return;
  }
  for (let i = 0; i < alerts.length; i += 25) {
    const r = await call('/sync/alerts', { method: 'POST', body: JSON.stringify({ alerts: alerts.slice(i, i + 25) }) });
    console.log(`alerts: ${r.received} sent, ${r.changed} new, ${r.queued} posts queued`);
  }
}

/** Runs fn over items with limited concurrency (be polite to Steam). */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}
