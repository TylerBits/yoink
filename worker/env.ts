import type { QueueMsg } from '../shared/types.ts';

export interface Env {
  DB: D1Database;
  SNAPSHOTS: R2Bucket;
  ALERTS: Queue<QueueMsg>;
  DISCORD_APPLICATION_ID: string;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_BOT_TOKEN: string;
  STEAM_API_KEY: string;
  ITAD_API_KEY: string;
  WORKER_SYNC_SECRET: string;
  GITHUB_DISPATCH_TOKEN: string;
  GITHUB_REPO: string;
  GITHUB_WORKFLOW: string;
  HUB_CHANNEL_ID?: string;
}
