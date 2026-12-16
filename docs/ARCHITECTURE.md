# Yoink architecture

```mermaid
flowchart LR
  CF["Worker cron */30"] -- workflow_dispatch --> GHA["GitHub Actions: jobs/run.ts"]
  GHA -- "GET /sync/tracked" --> W["Worker"]
  GHA -- "PUT /sync/snapshot/*.json" --> D1[(D1 snapshots)]
  GHA -- "POST /sync/alerts" --> W
  W -- hash-diff + route --> D1[(D1)]
  W -- sendBatch --> Q[[Queue yoink-alerts]]
  Q -- "10 per batch" --> Discord
  Discord -- "HTTP interactions" --> W
  W -- "/deal /drops read" --> D1
  Q -- "1 post per update" --> HUB["Hub Announcement channel per game"]
  HUB -- "Discord Follow (free fan-out)" --> Servers["Following servers"]
  Web["Worker static assets: web/"] -- "/public/telemetry.json" --> W
```

## Flow

1. **Cron** (`worker/sync.ts` `dispatchPoll`) calls GitHub's `workflow_dispatch` for `poll.yml` every 30 min (freebies + patches hourly) with `GITHUB_DISPATCH_TOKEN`. GitHub's own `schedule:` is not used (hours of delay, 60-day pause). The same cron queues due **Remind Me** pings and prunes 90-day-old hashes.
2. **Poll** (`jobs/`) asks the Worker which apps are tracked (deduplicated by `app_id`) and which regions servers use, then:
   - `deals.ts`: ITAD `lookup` + `prices/v3` per region, official stores only, badge `NEW HISTORICAL LOW` / `MATCHES HISTORICAL LOW` / `NEAR LOW` (≤10% above low, same currency only).
   - `drops.ts`: dropsalerts.com campaigns matched to owned games by normalized name (`ALIASES` for spelling differences). Upstream failure keeps the previous snapshot.
   - `freebies.ts`: GamerPower; keep-forever alerts, free weekends in the snapshot only.
   - `patches.ts`: `GetNewsForApp` (`feeds=steam_community_announcements`, `maxlength=0`, one call per app), only notes from the last 48 h. Patch notes = `patchnotes` tag or an update-ish title; hub-followed games get all official news. Hot apps (top 100 by trackers, every followed game) every hour, the rest every 6 h (`isDue`). Non-Steam games come from `shared/sources.ts` (Mojang launcher JSON, Riot page JSON), fetched only while someone follows them.
3. **Fan-out** (`POST /sync/alerts`, ≤50 per call): one batched read of `alert_state_hashes`, unchanged alerts dropped, then one batch that writes changed hashes and runs each alert's routing query. Routing: freebies → every `freebies` subscription; deals/drops/patches → guilds where a user tracking the app has used Yoink (`user_guilds`), deals also matching the guild region. Each target becomes one Queue message.
4. **Game hub** (`worker/hub.ts`): `/follow` creates (once per game) an Announcement channel in a `HUB_GUILD_IDS` guild and calls Discord's followers API for the server's channel. Each update is posted there once (up to 3 messages, `updateCard`) and crossposted; Discord copies it to every follower. Servers following a game are left out of the per-server patches route, so nobody gets it twice. Non-patch news and non-Steam games go to the hub only. `game_follows.webhook_id` stores the follower webhook: `/unfollow` deletes it directly, a repeat `/follow` checks it, and `/setup patches` prunes rows whose webhook was deleted by hand. A multi-part hub post is one Queue message, posted in order and never retried after part one.
5. **Queue consumer** posts (Forum channel → new thread), crossposts Hub posts, retries 429/5xx, and deletes subscriptions on 403/404.

## Interactions

`worker/interactions.ts`. Ed25519 verified with Web Crypto. `/deal`, `/drops`, `/patch`, `/link-steam` reply type 5 and finish with a webhook PATCH from `ctx.waitUntil`. Buttons: `Yoinked (N)` / `W Deal` toggle a row in `reactions` and relabel via type 7; `Remind Me (6h)` needs a server with Yoink installed (no DMs, ever). No Gateway and no privileged intents.

## Free-tier budget

| Limit | How Yoink stays under |
|---|---|
| Worker 10 ms CPU, 3 s reply | Slow work deferred; polling in Actions |
| 50 subrequests / invocation | Queue batches of 10 (≤20 Discord calls); `/link-steam` uses ≤5 |
| D1 50 queries / invocation | `env.DB.batch` |
| D1 writes | Hash-diff: unchanged alerts write nothing |
| KV 1k writes/day | KV not used; snapshots go to D1 (no R2: it has no hard spending cap) |
| Steam throttling on shared CI IPs | 4 requests in flight, 10 s timeout, 429 → Retry-After / 2-4-8 s backoff |
| Queues 10k ops/day | ~3 ops per post ≈ 3k posts/day. Game updates use 1–3 posts each however many servers follow (Discord Follow does the fan-out) |
| GitHub Actions minutes | Unlimited while the repo is **public**. Private would burn the 2,000 min/month on the 30-min dispatches alone |
| Steam Web API (~100k calls/day) | One call per due app; hot/cold rotation ≈ 300×24 + 3,000×4 ≈ 19k/day |
| Hub guild 500 channels | `HUB_GUILD_IDS` takes a list; the next guild is used at 490 |
| 15 followed channels per target channel | `/follow` explains it and asks for another channel |

### Hub guild requirements (every guild in `HUB_GUILD_IDS`)

1. **Community enabled.** Discord only allows Announcement channels (`type: 5`) in Community servers.
2. **Named `Yoink`, with Yoink's avatar as the server icon.** Followed posts show in other servers as `Yoink #counter-strike-2 [SERVER]`, so this is the sender branding.
3. **Game channels can be private.** Hide them from `@everyone` (only the mandatory Community system channels stay visible), and give Yoink a role with **Manage Channels, View Channels, Send Messages, Embed Links**. Manage Messages is not needed: Yoink only crossposts its own posts.

Yoink creates game channels uncategorized (categories cap at 50) with slug names (`gta-online`). At 480 channels in D1, or if Discord answers `30013`, it moves on to the next guild in the list. `HUB_USE_LEGACY_EMBEDS = "true"` switches hub posts to classic embeds if Components V2 posts don't survive crossposting; the poller reads it from `/sync/tracked`.

## Data

`migrations/0004_hub.sql`: `hub_channels` (game_key → hub channel, follower count), `game_follows`. `migrations/0001_init.sql`: `users`, `guilds`, `guild_subscriptions`, `user_guilds`, `tracked_apps`, `user_tracked_games`, `alert_state_hashes`, `reactions`, `reminders`. `0002_future_seams.sql`: empty tables for V1.5 Gamerscore and V2.0 coins/entitlements (types in `shared/future.ts`). `/unlink-steam` deletes from all of them.

## Deploy

`scripts/setup.ps1 -Mode Provision|Secrets|Deploy|All` does all of this; by hand:

```powershell
npm ci
npx wrangler login
npx wrangler d1 create yoink-db            # paste database_id into wrangler.toml
npx wrangler d1 migrations apply yoink-db --remote
npx wrangler queues create yoink-alerts
'DISCORD_BOT_TOKEN','DISCORD_PUBLIC_KEY','DISCORD_APPLICATION_ID','STEAM_API_KEY','ITAD_API_KEY','GITHUB_DISPATCH_TOKEN','WORKER_SYNC_SECRET' | % { npx wrangler secret put $_ }
npx wrangler deploy
gh secret set WORKER_URL; gh secret set WORKER_SYNC_SECRET; gh secret set STEAM_API_KEY; gh secret set ITAD_API_KEY; gh secret set DROPSALERTS_API_KEY
$env:DISCORD_APPLICATION_ID='...'; $env:DISCORD_BOT_TOKEN='...'; node scripts/register-commands.ts   # add --guild <id> for instant testing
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

Developer Portal: Interactions Endpoint URL `https://<worker>/interactions`; Installation → Guild Install + User Install; bot permissions View Channels, Send Messages, Send Messages in Threads, Create Public Threads, Embed Links, Read Message History, Manage Webhooks for `/follow` (`309774601216`). In the hub guild(s) only, give Yoink a role with Manage Channels and set `HUB_GUILD_IDS`. All privileged intents off. Optional: `HUB_CHANNEL_ID` var = an Announcement channel for freebies + major drops (crossposted so other servers can Follow).
