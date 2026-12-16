-- V1.5 / V2.0 seams. Nothing reads or writes these yet; /unlink-steam already deletes from them.

-- V1.5 Steam Squad Gamerscore: weekly per-game score, capped at 1000 G per game.
CREATE TABLE achievement_snapshots (
  discord_id TEXT NOT NULL,
  app_id     INTEGER NOT NULL,
  week       TEXT NOT NULL, -- ISO week, e.g. 2027-W02
  unlocked   INTEGER NOT NULL DEFAULT 0,
  gamerscore INTEGER NOT NULL DEFAULT 0 CHECK (gamerscore BETWEEN 0 AND 1000),
  flagged    INTEGER NOT NULL DEFAULT 0, -- SAM anomaly (>15 unlocks / 60 s)
  PRIMARY KEY (discord_id, app_id, week)
);
CREATE INDEX idx_ach_app ON achievement_snapshots (app_id);

-- V2.0 earned-only coins. Append-only; no transfers, no purchases.
CREATE TABLE coin_ledger (
  id         INTEGER PRIMARY KEY,
  discord_id TEXT NOT NULL,
  delta      INTEGER NOT NULL,
  reason     TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_coins_user ON coin_ledger (discord_id);

-- V2.0 entitlements from any billing provider (Discord SKUs, LemonSqueezy, Paddle).
CREATE TABLE entitlements (
  id          TEXT PRIMARY KEY, -- provider-scoped id, e.g. discord:123 or paddle:sub_abc
  provider    TEXT NOT NULL CHECK (provider IN ('discord', 'lemonsqueezy', 'paddle')),
  sku         TEXT NOT NULL,
  discord_id  TEXT,
  guild_id    TEXT,
  starts_at   INTEGER,
  ends_at     INTEGER
);
CREATE INDEX idx_entitlements_user ON entitlements (discord_id);
CREATE INDEX idx_entitlements_guild ON entitlements (guild_id);
