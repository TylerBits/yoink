# Yoink — Steam Deals, Twitch Drops & Patches

A Discord app that posts **Components V2** cards when:

- a wishlisted or `/track`ed game hits a **historical low on an official store** (Steam, Fanatical, Humble, Green Man Gaming, GOG; never keyshops),
- **Twitch drops** go live for a game in your Steam library,
- a game goes **100% off, free to keep** (Epic, Steam, GOG),
- the developer posts **official Steam patch notes**.

Runs at **$0/month**: Cloudflare Workers Free (HTTP interactions, D1, Queues, one cron) + GitHub Actions on a public repo.

## Commands

| Command | Where | What |
|---|---|---|
| `/deal game` | anywhere (User Install too) | Best official price vs historical low, in your region |
| `/drops [game]` | anywhere | Live drops for your games, or one game |
| `/patch game` | anywhere | Latest official patch notes |
| `/link-steam profile [region]` | anywhere | Watch your wishlist + library. Private profile → 2-step fix card, and `/track` still works |
| `/unlink-steam` | anywhere | Hard-deletes every row tied to your Discord ID |
| `/track game`, `/untrack game` | anywhere | Manual watch list |
| `/setup [feed] [channel] [role] [region]` | servers, Manage Server | Route `deals` / `drops` / `freebies` / `patches` to a text, announcement or forum channel |
| `/follow game channel`, `/unfollow game [channel]` | servers, Manage Server | Full official update posts for any Steam game, Minecraft, VALORANT or League, delivered through Discord's channel Follow |

## Layout

```
worker/      Cloudflare Worker: interactions, /sync API, queue consumer, cron
jobs/        GitHub Actions pollers: deals (ITAD), drops (dropsalerts), freebies (GamerPower), patches (Steam)
shared/      Types, Components V2 builders + validator, cards, adapters, formatters, emojis, hashing
web/         Worker static assets (web/): landing, live card preview, telemetry strip, legal pages
migrations/  D1 schema
scripts/     setup.ps1, register-commands.ts, build-web.ts
tests/       node --test
```

## Develop

```powershell
npm ci
npm run check      # typecheck worker + node code
npm test           # unit tests
npm run build:web  # regenerate web/samples.json from the real card builders (validated)
npm run dev        # wrangler dev (local D1/Queue); put secrets in .dev.vars
node jobs/run.ts drops --dry-run   # needs WORKER_URL + WORKER_SYNC_SECRET for /sync/tracked
```

## Deploy

`.\scripts\setup.ps1 -Mode Provision`, then `-Mode Secrets`, then `-Mode Deploy`. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#deploy).
