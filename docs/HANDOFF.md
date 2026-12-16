# Handoff — Yoink

Yoink is a standalone TypeScript Discord app: Cloudflare Workers Free (HTTP interactions, D1, Queues, one cron) plus GitHub Actions for polling. Repo `TylerBits/yoink`. It shares no code, IDs or infrastructure with any other bot.

## How it runs

| Piece | Where | Notes |
|---|---|---|
| Slash commands, buttons, autocomplete | `worker/interactions.ts` | Ed25519-verified HTTP interactions; slow commands defer (type 5) |
| Sync API (`/sync/tracked`, `/sync/snapshot/*`, `/sync/alerts`) | `worker/sync.ts` | `Authorization: Bearer WORKER_SYNC_SECRET` |
| Fan-out + large-library writes | Queue `yoink-alerts` → `deliver()` | 10 msgs/batch; prunes channels on 403/404 |
| Cron `*/30` | `worker/index.ts` | dispatches `poll.yml` (deals+drops every run, freebies+patches at :00), reminders, command sync |
| Polling | `jobs/` on GitHub Actions | ITAD deals, dropsalerts Twitch drops, GamerPower freebies, Steam + curated game updates |
| Game updates hub | `/follow`, `/unfollow` in `worker/interactions.ts` | One Announcement channel per game in `HUB_GUILD_IDS`; servers Follow it, Discord does the fan-out |
| Storage | D1 `yoink-db` | schema in `migrations/` |
| Web | Worker static assets from `web/` | live card preview + telemetry strip + legal pages |

Slash commands are registered by the Worker itself (on Discord's endpoint PING and on cron, only when `worker/commands.ts` changes). `scripts/register-commands.ts` is a manual fallback.

## Setup

```powershell
.\scripts\setup.ps1 -Mode Provision   # D1/Queue + first deploy (refuses to run on a non-yoink remote)
.\scripts\setup.ps1 -Mode Secrets     # hidden prompts → Cloudflare + GitHub Actions; generates WORKER_SYNC_SECRET
.\scripts\setup.ps1 -Mode Deploy      # Worker (+ web/ static assets), prints endpoint URL and invite links
```

Then in the Discord Developer Portal set the Interactions Endpoint URL to `https://<worker>/interactions`.

Game hub: create a guild per `docs/ARCHITECTURE.md` → *Hub guild requirements* (**Community on**, named `Yoink` with Yoink's icon, game channels private, Yoink role with Manage Channels + View Channels + Send Messages + Embed Links), put its ID in `HUB_GUILD_IDS` in `wrangler.toml`, then `npx wrangler d1 migrations apply yoink-db --remote` and `npm run deploy`. New slash commands register themselves: the Worker PUTs `worker/commands.ts` when its hash changes, on the next cron (≤30 min) or when the endpoint URL is saved in the Developer Portal. Immediate: `$env:DISCORD_APPLICATION_ID='…'; $env:DISCORD_BOT_TOKEN='…'; node scripts/register-commands.ts`.

## Next up: Steam-linked personal tracking (approved plan, not started)

Plan: `docs/PLAN-steam-prefs.md`. Ship in order, one commit + deploy per step:
- **0. `app_stats` cache.** This fixes an existing D1 read ceiling: `/sync/tracked` scans the whole `user_tracked_games` table 48 times a day.
- **A.** `0005_prefs.sql`, daily wishlist / weekly library re-sync (`jobs/library.ts`), mute-aware routing, owned-games cap.
- **B.** `/mygames` and non-Steam drop picks.
- **C.** Deal triggers (`low` | `cut:N` | `price:N`).
- **D.** Web dashboard (Discord OAuth `identify`, HMAC session cookie). The user sets `DISCORD_CLIENT_SECRET` and `SESSION_SECRET` themselves.

Hard rule: everything stays on free tiers and free API keys until subscriptions pay. Each step must respect the guardrail table in the plan.

## Live status (verified 2026-12-17)

- `0004_hub.sql` is applied on remote D1. `/follow` and `/unfollow` are live: the Worker registers commands on cron when `worker/commands.ts` changes. Saving an unchanged Interactions Endpoint URL in the Developer Portal did **not** trigger a re-sync, so wait for the next `*/30` cron or run `scripts/register-commands.ts`.
- Hub guild **Yoink** (`1582868495375278154`, in `HUB_GUILD_IDS`): Community on; @everyone cannot send messages; Yoink's role has Manage Channels, View Channels, Send Messages, Embed Links and Manage Webhooks.
- Test follower server **Yoink Test** (`1582869514113130669`), `#general`.
- End-to-end test with Apex Legends (`steam:1172470`):
  - `/follow` created an uncategorized `#apex-legends` Announcement channel and attached the follower webhook.
  - A `feeds=patches` poll queued **1** post (the hub only). The crossposted copy arrived as `Yoink #apex-legends [SERVER]`.
  - `/unfollow` removed the webhook (Channels Followed: 0) and set followers to 0.
- **Components V2 crossposting: VERIFIED.** Headings, body, gallery images, link buttons and footer all survive Follow, so `HUB_USE_LEGACY_EMBEDS = "false"` stays.
- **ITAD v3 live deals: VERIFIED.** In Yoink Test, `/deal Cyberpunk 2077` returned $17.99 at GOG (-70%, matches historical low). `/setup feed:deals channel:#general` worked, and `/track` was run for 3 games. A `feeds=deals` poll logged `deals: 3 apps × 1 regions, 1 at or near historical lows` with no ITAD 401/403 or schema errors, and the Cyberpunk alert card arrived in #general with the user ping.
- V1.0 feed status:

  | Feed | Status |
  |---|---|
  | deals | VERIFIED end to end (ITAD v3 → Queue → channel) |
  | patches | VERIFIED end to end (Steam → hub → Follow crosspost) |
  | drops | Polls cleanly on cron (`151 live campaigns, 15 for owned or top games`). Channel delivery not live-tested: no server subscribes yet. |
  | freebies | Polls cleanly on cron (`5 keep-forever, 0 temporary`). Channel delivery not live-tested: no server subscribes yet. |

- Test state left in Yoink Test: deals feed → #general, and TylerBits tracks Cyberpunk 2077 (1091500) so future deal polls have one real app. RDR2 and The Witcher 3 were untracked.
- Housekeeping: `shared/samples.ts` uses a fixed `SAMPLE_NOW`, so `npm run build:web` no longer dirties `web/samples.json`. Workflows use `actions/checkout@v7` and `actions/setup-node@v7` (Node 24).
- Manual leftover: the hub server has **no icon yet**. Upload Yoink's avatar in the hub's Server Settings; it is the sender branding on every followed post.

## Decisions to remember

- Deal cards: official stores only (`OFFICIAL_SHOPS`), ITAD URLs passed through untouched. Footer is `Official authorized stores via ITAD`; flip `AFFILIATE_MODE` in `shared/brand.ts` once direct affiliate feeds exist.
- Freebies: full games on Steam/Epic/GOG only. Steam ones need ≥75% positive of ≥250 reviews; Epic/GOG exempt.
- Hub drops: ≥3 linked owners, or any owner while fewer than 10 users are linked, or a curated top-15 game (`TOP_DROP_GAMES`).
- `/link-steam` libraries over 250 games are written through the Queue in 100-game chunks; every INSERT is ≤20 rows (≤100 bound params).
- Game updates scale through Discord's channel Follow, not our Queue: one hub post per update, free for any number of servers. Keep the repo **public** (unlimited Actions minutes).
- GTA Online: big events come from GTA V Enhanced's Steam news (app 3240220). The weekly bonus posts are only on Rockstar Newswire, which blocks plain fetches, so they stay in the separate GTAO Weekly Bot.
- Fortnite has no fetchable official feed (403), so it is not a curated source.
- `ponytail:` comments mark deliberate shortcuts (run `/ponytail-debt` to list them).

## Not done yet

- Kick drops (no verified public API).
- V1.5 Gamerscore and V2.0 economy: tables in `0002_future_seams.sql`, types in `shared/future.ts`, nothing else.
- Application-owned emoji IDs in `shared/emojis.ts` are empty (fallback symbols used).
