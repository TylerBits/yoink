// Official-store historical lows for every wishlisted / tracked app, per server region.
import { dealCard } from '../shared/cards.ts';
import { hashOf } from '../shared/hash.ts';
import { itadIds, itadPrices, pickDeal } from '../shared/itad.ts';
import type { Alert, Deal, TrackedState } from '../shared/types.ts';
import { postAlerts, putSnapshot } from './worker-client.ts';

export async function runDeals(tracked: TrackedState): Promise<number> {
  const key = process.env.ITAD_API_KEY;
  if (!key) throw new Error('ITAD_API_KEY is not set');
  const apps = new Map(tracked.apps.filter((a) => a.deal).map((a) => [a.app_id, a]));
  const ids = await itadIds([...apps.keys()], key);
  const byGame = new Map([...ids].map(([appId, gameId]) => [gameId, appId]));
  const regions = tracked.regions.length ? tracked.regions : ['US'];

  const snapshot: Record<string, Deal> = {};
  const alerts: Alert[] = [];
  for (const region of regions) {
    for (const entry of await itadPrices([...byGame.keys()], region, key)) {
      const appId = byGame.get(entry.id)!;
      const deal = pickDeal(entry, appId, apps.get(appId)?.name ?? `App ${appId}`, region);
      if (!deal?.badge) continue;
      snapshot[`${region}:${appId}`] = deal;
      alerts.push({
        feed: 'deals',
        key: `deal:${region}:${appId}`,
        hash: await hashOf({ shop: deal.shop, price: deal.price, badge: deal.badge, since: deal.since }),
        appId,
        region,
        thread: `${deal.name}: ${deal.badge}`,
        message: dealCard(deal),
      });
    }
  }
  await putSnapshot('deals.json', snapshot);
  await postAlerts(alerts);
  console.log(`deals: ${apps.size} apps × ${regions.length} regions, ${alerts.length} at or near historical lows`);
  return alerts.length;
}
