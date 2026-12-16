-- Game update hub: one Announcement channel per game in Yoink's own hub guild(s), created on first /follow.
-- Servers Follow it, so Discord copies each update to every follower: no Queue ops or API calls per server.
CREATE TABLE hub_channels (
  game_key   TEXT PRIMARY KEY, -- steam:<appid> or a shared/sources.ts key such as mc:java
  app_id     INTEGER,          -- Steam app id, NULL for non-Steam sources
  name       TEXT NOT NULL,
  guild_id   TEXT NOT NULL,
  channel_id TEXT NOT NULL UNIQUE,
  followers  INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_hub_guild ON hub_channels (guild_id);

-- Which server channels follow which hub channel: follower counts for poll priority, and
-- these servers are skipped by the per-server patches route so they never get an update twice.
CREATE TABLE game_follows (
  guild_id   TEXT NOT NULL,
  game_key   TEXT NOT NULL REFERENCES hub_channels (game_key) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  webhook_id TEXT, -- the follower webhook Discord created; deleted directly on /unfollow, checked to prune stale rows
  PRIMARY KEY (guild_id, game_key, channel_id)
);
CREATE INDEX idx_follows_game ON game_follows (game_key);
