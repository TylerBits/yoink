// GitHub Actions entry: node jobs/run.ts [deals] [drops] [freebies] [patches] [--dry-run]
// The Worker cron picks the feeds: deals+drops every 30 min, all four on the hourly run.
// Each feed is isolated: one upstream failing never stops the others.
import type { Telemetry } from '../shared/types.ts';
import { runDeals } from './deals.ts';
import { runDrops } from './drops.ts';
import { runFreebies } from './freebies.ts';
import { runPatches } from './patches.ts';
import { getTracked, putSnapshot } from './worker-client.ts';

const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const want = (name: string) => !wanted.length || wanted.includes(name);

const tracked = await getTracked();
const results: Record<string, number> = {};
let failed = false;

for (const [name, run] of [
  ['deals', () => runDeals(tracked)],
  ['drops', () => runDrops(tracked)],
  ['freebies', () => runFreebies()],
  ['patches', () => runPatches(tracked)],
] as const) {
  if (!want(name)) continue;
  try {
    results[name] = await run();
  } catch (e) {
    failed = true;
    console.error(`${name} failed:`, e);
  }
}

// Telemetry on the hourly full run.
if (['deals', 'drops', 'freebies', 'patches'].every(want)) {
  const telemetry: Telemetry = {
    gamesTracked: tracked.apps.length,
    activeDrops: Math.max(0, results.drops ?? 0),
    dealsSpotted: Math.max(0, results.deals ?? 0),
    freebies: Math.max(0, results.freebies ?? 0),
    updatedAt: new Date().toISOString(),
  };
  await putSnapshot('telemetry.json', telemetry);
}
process.exit(failed ? 1 : 0);
