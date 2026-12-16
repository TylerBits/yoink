# Yoink architecture

```mermaid
flowchart LR
  CF["Worker cron */30"] -- workflow_dispatch --> GHA["GitHub Actions: jobs/run.ts"]
  GHA -- "GET /sync/tracked" --> W["Worker"]
  GHA -- "PUT /sync/snapshot/*.json" --> R2[(R2 snapshots)]
  GHA -- "POST /sync/alerts" --> W
  W -- hash-diff + route --> D1[(D1)]
  W -- sendBatch --> Q[[Queue yoink-alerts]]
  Q -- "10 per batch" --> Discord
  Discord -- "HTTP interactions" --> W
  W -- "/deal /drops read" --> R2
  Pages["Pages: web/"] -- "/public/telemetry.json" --> W
```

## Flow

1. **Cron** (`worker/sync.ts` `dispatchPoll`) calls GitHub's `workflow_dispatch` for `poll.yml` every 30 min (freebies + patches hourly) with `GITHUB_DISPATCH_TOKEN`. GitHub's own `schedule:` is not used (hours of delay, 60-day pause). The same cron queues due **Remind Me** pings and prunes 90-day-old hashes.
2. **Poll** (`jobs/`) asks the Worker which apps are tracked (deduplicated by `app_id`) and which regions servers use, then:
   - `deals.ts`: ITAD `lookup` + `prices/v3` per region, official stores only, badge `NEW HISTORICAL LOW` / `MATCHES HISTORICAL LOW` / `NEAR LOW` (≤10% above low, same currency only).
   - `drops.ts`: dropsalerts.com campaigns matched to owned games by normalized name (`ALIASES` for spelling differences). Upstream failure keeps the previous R2 snapshot.
   - `freebies.ts`: GamerPower; keep-forever alerts, free weekends in the snapshot only.
   - `patches.ts`: `GetNewsForApp` with `feeds=steam_community_announcements&tags=patchnotes`, re-filtered client side, only notes from the last 48 h.
3. **Fan-out** (`POST /sync/alerts`, ≤50 per call): one batched read of `alert_state_hashes`, unchanged alerts dropped, then one batch that writes changed hashes and runs each alert's routing query. Routing: freebies → every `freebies` subscription; deals/drops/patches → guilds where a user tracking the app has used Yoink (`user_guilds`), deals also matching the guild region. Each target becomes one Queue message.
4. **Queue consumer** posts (Forum channel → new thread), crossposts Hub posts, retries 429/5xx, and deletes subscriptions on 403/404.

## Interactions

`worker/interactions.ts`. Ed25519 verified with Web Crypto. `/deal`, `/drops`, `/patch`, `/link-steam` reply type 5 and finish with a webhook PATCH from `ctx.waitUntil`. Buttons: `Yoinked (N)` / `W Deal` toggle a row in `reactions` and relabel via type 7; `Remind Me (6h)` needs a server with Yoink installed (no DMs, ever). No Gateway and no privileged intents.

## Free-tier budget

| Limit | How Yoink stays under |
|---|---|
| Worker 10 ms CPU, 3 s reply | Slow work deferred; polling in Actions |
| 50 subrequests / invocation | Queue batches of 10 (≤20 Discord calls); `/link-steam` uses ≤5 |
| D1 50 queries / invocation | `env.DB.batch` |
| D1 writes | Hash-diff: unchanged alerts write nothing |
| KV 1k writes/day | KV not used; snapshots go to R2 |
| Queues 10k ops/day | ~3 ops per post ≈ 3k posts/day |

## Data

`migrations/0001_init.sql`: `users`, `guilds`, `guild_subscriptions`, `user_guilds`, `tracked_apps`, `user_tracked_games`, `alert_state_hashes`, `reactions`, `reminders`. `0002_future_seams.sql`: empty tables for V1.5 Gamerscore and V2.0 coins/entitlements (types in `shared/future.ts`). `/unlink-steam` deletes from all of them.

## Deploy

`scripts/setup.ps1 -Mode Provision|Secrets|Deploy|All` does all of this; by hand:

```powershell
npm ci
npx wrangler login
npx wrangler d1 create yoink-db            # paste database_id into wrangler.toml
npx wrangler d1 migrations apply yoink-db --remote
npx wrangler r2 bucket create yoink-snapshots
npx wrangler queues create yoink-alerts
'DISCORD_BOT_TOKEN','DISCORD_PUBLIC_KEY','DISCORD_APPLICATION_ID','STEAM_API_KEY','ITAD_API_KEY','GITHUB_DISPATCH_TOKEN','WORKER_SYNC_SECRET' | % { npx wrangler secret put $_ }
npx wrangler deploy
gh secret set WORKER_URL; gh secret set WORKER_SYNC_SECRET; gh secret set STEAM_API_KEY; gh secret set ITAD_API_KEY; gh secret set DROPSALERTS_API_KEY
$env:DISCORD_APPLICATION_ID='...'; $env:DISCORD_BOT_TOKEN='...'; node scripts/register-commands.ts   # add --guild <id> for instant testing
npm run deploy:web
```

| Secret | Where | Notes |
|---|---|---|
| `DISCORD_BOT_TOKEN`, `DISCORD_PUBLIC_KEY`, `DISCORD_APPLICATION_ID` | Worker | Developer Portal |
| `STEAM_API_KEY` | Worker + Actions | steamcommunity.com/dev/apikey |
| `ITAD_API_KEY` | Worker + Actions | isthereanydeal.com/apps |
| `GITHUB_DISPATCH_TOKEN` | Worker | Fine-grained PAT, this repo only, **Actions: Read and write** |
| `WORKER_SYNC_SECRET` | Worker + Actions | Random 32 bytes; Actions send `Authorization: Bearer …` |
| `WORKER_URL` | Actions | `https://yoink.<sub>.workers.dev` |
| `DROPSALERTS_API_KEY` | Actions | Optional, avoids rate limits |

Developer Portal: Interactions Endpoint URL `https://<worker>/interactions`; Installation → Guild Install + User Install; bot permissions View Channels, Send Messages, Send Messages in Threads, Create Public Threads, Embed Links, Read Message History (`309237730304`). All privileged intents off. Optional: `HUB_CHANNEL_ID` var = an Announcement channel for freebies + major drops (crossposted so other servers can Follow).
