# AGENT.md — Yoink

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first.

## Rules

1. **No secrets, SteamIDs, guild/channel IDs or webhook URLs in git.** Secrets live in Worker secrets and GitHub Actions secrets only.
2. **Components V2 only.** Build messages with `shared/components.ts` + `shared/cards.ts`. Never `content`/`embeds`. Run `npm run build:web` (validates every sample) after card changes.
3. **Accent colors are fixed by feed:** emerald `#10B981` freebies/lows, violet `#8B5CF6` drops, amber `#F59E0B` patches, lime `#A3E635` neutral.
4. **Official stores only** in deal cards (`OFFICIAL_SHOPS` in `shared/itad.ts`). Pass deal URLs through untouched.
5. **Worker stays thin:** anything slow in an interaction defers (type 5) and finishes in `ctx.waitUntil`. Heavy polling belongs in `jobs/`.
6. **D1:** batch statements with `env.DB.batch`, max 100 bound parameters per statement, hash-diff before writing.
7. **Never DM.** Alerts go to channels a server chose with `/setup`.
8. Hard bans: keyshop links, retail scrapers, unsolicited DMs, message reading/XP/moderation/music/crypto, Administrator permission.
9. `ponytail:` comments mark deliberate shortcuts and their ceiling.

## Verify before committing

```powershell
npm run check; npm test; npm run build:web
```
