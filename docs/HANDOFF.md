# Handoff — Yoink

Yoink is a standalone TypeScript Discord app: Cloudflare Workers Free (HTTP interactions, D1, R2, Queues, one cron) plus GitHub Actions for polling. Repo `TylerBits/yoink`. It shares no code, IDs or infrastructure with any other bot.

## How it runs

| Piece | Where | Notes |
|---|---|---|
| Slash commands, buttons, autocomplete | `worker/interactions.ts` | Ed25519-verified HTTP interactions; slow commands defer (type 5) |
| Sync API (`/sync/tracked`, `/sync/snapshot/*`, `/sync/alerts`) | `worker/sync.ts` | `Authorization: Bearer WORKER_SYNC_SECRET` |
| Fan-out + large-library writes | Queue `yoink-alerts` → `deliver()` | 10 msgs/batch; prunes channels on 403/404 |
| Cron `*/30` | `worker/index.ts` | dispatches `poll.yml` (deals+drops every run, freebies+patches at :00), reminders, command sync |
| Polling | `jobs/` on GitHub Actions | ITAD deals, dropsalerts Twitch drops, GamerPower freebies, Steam patch notes |
| Storage | D1 `yoink-db`, R2 `yoink-snapshots` | schema in `migrations/` |
| Web | Pages project `yoink` from `web/` | live card preview + telemetry strip + legal pages |

Slash commands are registered by the Worker itself (on Discord's endpoint PING and on cron, only when `worker/commands.ts` changes). `scripts/register-commands.ts` is a manual fallback.

## Setup

```powershell
.\scripts\setup.ps1 -Mode Provision   # D1/R2/Queue/Pages + first deploy (refuses to run on a non-yoink remote)
.\scripts\setup.ps1 -Mode Secrets     # hidden prompts → Cloudflare + GitHub Actions; generates WORKER_SYNC_SECRET
.\scripts\setup.ps1 -Mode Deploy      # Worker + Pages, prints endpoint URL and invite links
```

Then in the Discord Developer Portal set the Interactions Endpoint URL to `https://<worker>/interactions`.

## Decisions to remember

- Deal cards: official stores only (`OFFICIAL_SHOPS`), ITAD URLs passed through untouched. Footer is `Official authorized stores via ITAD`; flip `AFFILIATE_MODE` in `shared/brand.ts` once direct affiliate feeds exist.
- Freebies: full games on Steam/Epic/GOG only. Steam ones need ≥75% positive of ≥250 reviews; Epic/GOG exempt.
- Hub drops: ≥3 linked owners, or any owner while fewer than 10 users are linked, or a curated top-15 game (`TOP_DROP_GAMES`).
- `/link-steam` libraries over 250 games are written through the Queue in 100-game chunks; every INSERT is ≤20 rows (≤100 bound params).
- `ponytail:` comments mark deliberate shortcuts (run `/ponytail-debt` to list them).

## Not done yet

- Kick drops (no verified public API).
- V1.5 Gamerscore and V2.0 economy: tables in `0002_future_seams.sql`, types in `shared/future.ts`, nothing else.
- Application-owned emoji IDs in `shared/emojis.ts` are empty (fallback symbols used).
