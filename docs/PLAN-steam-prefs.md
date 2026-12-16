# Plan: Steam-linked personal tracking: auto re-sync, /mygames, non-Steam drop picks, deal triggers, web dashboard

## Context
`/link-steam` already pulls a public profile's **owned** games (drops + patches) and **wishlist** (deals) into `user_tracked_games`, and `/track` adds Steam games by hand. Gaps:
- The import is a one-time snapshot. New wishlist adds are never watched until the user re-links.
- Users can't see or mute what got imported. Re-linking also wipes everything (`DELETE … source IN ('owned','wishlist')`).
- Twitch drop games that aren't Steam apps (Valorant, LoL, Fortnite…) can't be picked at all, because tracking is keyed on `app_id`.
- Deals fire only at historical lows (`badge`), so users can't say "any 50%+ sale" or "under $20".

Goal: linking Steam auto-picks your drops and sales and keeps them fresh. You fine-tune in Discord (`/mygames`) or on a web dashboard, and everything stays on free tiers.

User decisions: all four features (auto re-sync, /mygames, non-Steam drop picks, deal triggers), plus Discord **and** a web dashboard.

## Free-tier guardrails (hard requirement: $0 until subscriptions pay)
Every feature must fit Workers Free, D1 Free, Queues Free, public-repo Actions, and the free Steam, ITAD and DropsAlerts keys. The real ceilings found, and how this plan stays under them:

| Limit | Risk | Guardrail in this plan |
|---|---|---|
| **D1: 5M rows read/day** | **Existing bug:** `/sync/tracked` runs `GROUP BY` over all of `user_tracked_games` on every 30-min poll, 48×/day. At 1k users × 300 games ≈ 14M reads/day. | New `app_stats(app_id, deal, patch, sale, users)` table, recomputed only for apps a write touched (track, link, re-sync, mute). `/sync/tracked` reads `app_stats`, so reads scale with *apps*, not *rows*. |
| **D1: 100k rows written/day** | Each `/link-steam` writes the whole library. 500-game libraries cap new links at about 200/day. | Store only owned games that matter: **top 150 by playtime + anything played in 2 weeks** (`playtime_forever` is already returned). Full wishlist (usually under 100). Re-sync writes **diffs only**. Sessions are stateless cookies, so 0 writes. `ponytail:` caps marked. |
| **Workers Free: 100k req/day, 10 ms CPU** | Dashboard API calls and HMAC. | One `GET /api/me` per page load. Saves are batched (debounced PATCH of ≤100 rows). Static pages are served as assets, which don't count against the request budget. HMAC (WebCrypto) and D1 stay well under 10 ms. |
| **Queues Free: 10k ops/day (~3k posts)** | Sale-rule deals create more alerts. | `MAX_ALERTS = 50` per run is kept. Sale alerts go out once per deal (hash includes `since`). One post per channel with combined pings is already how routing works. |
| **Steam Web API key: ~100k calls/day** | Daily wishlist plus weekly library for every user. | Re-sync only **active** users (used Yoink in the last 30 days, tracked in `users.seen_at`). Rotation cap `RESYNC_PER_DAY = 3000` users/day (`ponytail:`, raise on paid). That's about 3.5k calls/day. |
| **ITAD free key (fair use, 200 ids/call)** | Auto-synced wishlists grow the tracked app count. | Deals tiering like patches: apps with ≥2 users, a `sale` rule, or a live discount are polled every run; the rest every 3 h (`app_id % 6`). 10k apps ≈ 50 → ~15 calls per run. |
| **GitHub Actions** | Unlimited because the repo is public. | Keep it public. The library job adds about 1 min/day. |
| **Discord OAuth** | Free. | `identify` scope only. No bot token is used for the dashboard. |

Paid-upgrade levers (documented, not built): raise `RESYNC_PER_DAY`, the owned-games cap and `MAX_ALERTS`; poll cold deal apps every run.

## Ship order (each step is usable on its own)
0. `app_stats` cache (fixes the existing read ceiling before adding load) →
A. Schema + re-sync + mute-aware routing → B. `/mygames` + non-Steam drop picks → C. deal triggers → D. web dashboard.

## A. Schema `migrations/0005_prefs.sql`
- `user_tracked_games` add `off INTEGER NOT NULL DEFAULT 0`: a bitmask of muted feeds (1 deals, 2 drops, 4 patches; 7 = game muted) and `deal_rule TEXT` (per-game override, NULL = user default).
- `users` add `deal_rule TEXT NOT NULL DEFAULT 'low'` (`low` | `cut:<n>` | `price:<n>`) and `synced_at INTEGER`.
- New `user_drop_games(discord_id REFERENCES users ON DELETE CASCADE, drop_key TEXT, name TEXT, PK(discord_id, drop_key))`. `drop_key` = `normalizeName(game)` (`shared/format.ts`).
- `unlinkSteam` table list (`worker/interactions.ts`) gains `user_drop_games`.
- `users` add `seen_at INTEGER` (set in `touchUser`, at most once a day) for "active user" re-sync.
- New `app_stats(app_id PK, deal, patch, sale, users)`. A helper `refreshStats(env, appIds)` in `worker/sql.ts` recomputes only the given apps and runs after every write path. `/sync/tracked` selects from `app_stats WHERE users > 0`. A one-time backfill runs in the migration.
- Owned-games cap: `linkSteam` and the re-sync keep the top 150 by `playtime_forever` plus any with `playtime_2weeks > 0`.

## A. Auto re-sync (free: runs on Actions, not Worker quota)
- `GET /sync/linked` in `worker/sync.ts` returns `[{discordId, steamId, region}]` for `steam_id64 IS NOT NULL`.
- New `jobs/library.ts` (feed `library`) reuses `fetchWishlist`, `fetchOwned`, `privacyStatus` and `fetchAppNames` from `shared/steam.ts`:
  - Every linked user's wishlist is refreshed daily.
  - The owned library is refreshed weekly, on the day where `hash(discordId) % 7` matches.
  - Concurrency is 4 with the existing `getJson` backoff.
  - It POSTs diffs `{discordId, privacy, wishlist?: number[], owned?: {appid,name}[]}` to `POST /sync/library` in chunks of 50 users.
- Worker `/sync/library` writes only **diffs**: INSERT new (`gameInserts`, `worker/sql.ts`), DELETE removed, never touching `off` or `deal_rule` of kept rows. Private profiles only update `privacy_status` and keep the last list.
- Change `linkSteam` to the same diff upsert instead of DELETE + insert, so re-linking keeps mutes. Extract a shared `syncUserGames(env, id, wishlist, owned?)` used by both, and keep the big-library queue chunking path (`storeLibrary`).
- `worker/cadence.ts`: add `library` to the 06:00 UTC dispatch. Check that `poll.yml` passes `STEAM_API_KEY`, and add it if not.
- Budget: about 1.15 Steam calls per user per day (10k users ≈ 12k/day, under Steam's ~100k). D1 writes happen only on changes.

## A. Mute-aware routing (`worker/sync.ts`)
- `routeQuery` adds `AND (t.off & ?5) = 0`, with the feed bit bound. `/sync/tracked`'s `deal`/`patch` aggregates ignore muted rows (`MAX(t.source IN (...) AND (t.off & 1) = 0)`), and fully muted apps drop out of polling.

## B. `/mygames` (ephemeral, Components V2)
- New command in `worker/commands.ts`, defer-free (DB only). Tabs (buttons): **Wishlist · Owned · Manual · Drops**, 10 per page, ◀ ▶. custom_id `mg:<tab>:<page>`, routed the same way as the existing component handlers in `worker/interactions.ts`.
- Each page: a text list (name, 🔕 when muted) plus a **multi-select** "Muted games" preselected from `off = 7`. Submitting updates `off` and re-renders (UPDATE_MESSAGE, type 7).
- **Deal rule** button opens a modal: `low` / min % off / max price. It writes `users.deal_rule`.
- A header line shows "Steam linked · last synced <t:…:R> · private profile warning" when relevant.
- Per-game per-feed toggles and per-game deal overrides live on the web dashboard. Discord gets mute-all per game only, to keep the components small.

## B. Non-Steam drop picks
- `/track` autocomplete (`worker/interactions.ts`) also offers live drop games from the `drops.json` snapshot whose `normalizeName` isn't a Steam result, with value `d:<drop_key>`. `track()` stores those in `user_drop_games`; `/untrack` and the `/mygames` Drops tab remove them.
- `/sync/tracked` adds `dropGames: {drop_key, users}[]`. `jobs/drops.ts` emits an alert when `byName` misses but `dropGames` has the key: `Alert.dropKey`, not `hubOnly`.
- `routeQuery`: when `a.dropKey` is set, join `user_drop_games` instead of `user_tracked_games`. Today an alert without `appId` goes to **every** subscriber, so this branch must come before that fallback. `/drops` (no game) also includes the user's `user_drop_games`.

## C. Deal triggers
- `/sync/tracked` apps add `sale INTEGER`, which is 1 if any non-muted user (or game override) on that app has a rule other than `low`.
- `jobs/deals.ts`: emit when `deal.badge || (app.sale && deal.cut > 0)`. The alert carries `cut`, `price` and `badge` (add to `Alert` in `shared/types.ts`). The hash stays the same (`shop, price, badge, since`).
- `routeQuery` (deals) filters each user with `COALESCE(t.deal_rule, u.deal_rule)`:
  `(r='low' AND ?badge) OR (r LIKE 'cut:%' AND ?cut >= CAST(substr(r,5) AS INT)) OR (r LIKE 'price:%' AND ?price <= CAST(substr(r,7) AS REAL))`.
  Price is in the user's region currency, so the modal says so.
- `ponytail:` more sale alerts mean more Queue ops. `MAX_ALERTS = 50` already caps each run. Raise it only with Workers Paid.

## D. Web dashboard (Discord OAuth, `identify` scope only)
- New `worker/web.ts`, mounted in `worker/index.ts` before the static fallback:
  - `GET /auth/login`: random `state` in a short-lived cookie, then a 302 to Discord authorize (`identify`).
  - `GET /auth/callback`: check `state`, exchange the code (`DISCORD_CLIENT_SECRET`), call `GET /users/@me` for the id. Set `yk_session` = `<id>.<exp>.<HMAC-SHA256>` (WebCrypto, `SESSION_SECRET`), HttpOnly, Secure, SameSite=Lax, 30 days. Reuse `safeEqual` from `worker/verify.ts`.
  - `GET /api/me`: link status, rule, synced_at, and all games plus drop games (cap 5k rows).
  - `PATCH /api/me/games` `[{appId, off, dealRule}]` (≤100 per request), `PUT /api/me/rule`, `DELETE /api/me/drop-games/:key`.
  - `POST /api/me/resync`: at most once an hour via `synced_at`; reuses `syncUserGames`.
  - `DELETE /api/me` reuses the unlink deletion, extracted from `unlinkSteam`. `POST /auth/logout`.
  - CSRF: mutating routes require `Origin` to be the Worker origin and a JSON content type.
- `web/me.html` + `web/me.js` (vanilla, existing `styles.css`): search box, tabs, a table with per-feed checkboxes (Deals/Drops/Patches) and a per-game deal-rule select, the default rule, a "Re-sync now" button and "Delete my data". Link it from `web/index.html`. `/link-steam` stays the Steam linking path, and the dashboard says so when unlinked.
- `worker/env.ts`: add `DISCORD_CLIENT_SECRET` and `SESSION_SECRET` (wrangler secrets). Update `web/privacy.html` (OAuth identify + session cookie) and `docs/ARCHITECTURE.md`.
- **Manual for the user** (secrets): reset/copy the OAuth2 client secret in the Developer Portal and run `wrangler secret put DISCORD_CLIENT_SECRET` and `SESSION_SECRET` themselves. Claude will not view them. Claude can add the redirect URL `https://yoink.tke-dickson.workers.dev/auth/callback` under OAuth2 → Redirects via Chrome.

## Critical files
`migrations/0005_prefs.sql` (new), `jobs/library.ts` (new), `worker/web.ts` (new), `web/me.html` + `web/me.js` (new), `worker/sync.ts`, `worker/interactions.ts`, `worker/commands.ts`, `worker/cadence.ts`, `worker/sql.ts`, `worker/index.ts`, `worker/env.ts`, `jobs/drops.ts`, `jobs/deals.ts`, `jobs/run.ts`, `shared/types.ts`, `.github/workflows/poll.yml`, `docs/HANDOFF.md`, `docs/ARCHITECTURE.md`, `web/privacy.html`.

## Verification
1. `npm test` (node:sqlite with real migrations), new cases:
   - Re-sync diff keeps `off`/`deal_rule` and removes de-wishlisted games.
   - A muted game gets no route.
   - A `dropKey` alert routes only to `user_drop_games` users, never to every subscriber.
   - Deal rules: `low` needs a badge, `cut:50` matches 60%, `price:20` matches 17.99.
   - Session cookie sign/verify: tampered or expired cookies are rejected.
   - `app_stats` matches a fresh `GROUP BY` after track, mute and re-sync.
   - The owned cap keeps the top 150 plus recent games.
   - The re-sync rotation respects `RESYNC_PER_DAY`.
   - Deals tiering puts cold apps only in their slot.
   - `/mygames` custom_id parsing.
2. `npm run check`, `npm run build:web`. Apply 0005 locally, then `--remote`, then `npm run deploy`.
3. Live in Yoink Test:
   - `/mygames`: mute Cyberpunk, run `gh workflow run poll.yml -f feeds=deals`, and expect no ping. Unmute, set rule `cut:50`, track RDR2 (on sale), clear its hash, re-poll, and expect an alert.
   - `/track Valorant` (drop pick), `-f feeds=drops`, and expect a pinged drop card.
   - `-f feeds=library` should log `library: N users, X added, Y removed`.
4. Web: in Chrome, log in at `/me.html` (the user approves Discord's OAuth consent), toggle a feed, and check the D1 row changed. Log out, then confirm `GET /api/me` returns 401.
5. Update `docs/HANDOFF.md`, commit, push.
