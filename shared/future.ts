// V1.5 / V2.0 extension seams: types only, nothing implements them yet.
// Matching tables live in migrations/0002_future_seams.sql.

/** V1.5 Steam Squad Gamerscore: 1000 G cap per game, weighted by global unlock rarity. */
export interface SquadScore {
  discordId: string;
  appId: number;
  week: string;
  unlocked: number;
  gamerscore: number;
  flagged: boolean; // SAM anomaly: >15 unlocks within 60 s
}

/** V2.0 earned-only coins. No purchase, transfer or /pay. */
export type CoinReason = 'weekly_recap' | 'rare_trophy' | 'backlog_wager' | 'sale_prediction';

/** V2.0 billing-agnostic entitlements (Discord Premium Apps SKUs or a Merchant of Record). */
export interface EntitlementProvider {
  readonly id: 'discord' | 'lemonsqueezy' | 'paddle';
  hasSku(target: { discordId?: string; guildId?: string }, sku: string): Promise<boolean>;
}
