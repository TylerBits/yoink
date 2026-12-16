-- Yoink V1 schema. Currency is not stored: Steam and ITAD return prices in the region's currency.

CREATE TABLE users (
  discord_id     TEXT PRIMARY KEY,
  steam_id64     TEXT,
  region         TEXT NOT NULL DEFAULT 'US',
  privacy_status TEXT NOT NULL DEFAULT 'unlinked' CHECK (privacy_status IN ('unlinked', 'public', 'partial', 'private')),
  linked_at      INTEGER
);

CREATE TABLE guilds (
  guild_id   TEXT PRIMARY KEY,
  region     TEXT NOT NULL DEFAULT 'US',
  created_at INTEGER NOT NULL
);

-- One channel per feed per guild. channel_type 15 = Forum (one thread per alert), 5 = Announcement.
CREATE TABLE guild_subscriptions (
  guild_id     TEXT NOT NULL REFERENCES guilds (guild_id) ON DELETE CASCADE,
  feed         TEXT NOT NULL CHECK (feed IN ('deals', 'drops', 'freebies', 'patches')),
  channel_id   TEXT NOT NULL,
  channel_type INTEGER NOT NULL DEFAULT 0,
  role_id      TEXT,
  filters      TEXT, -- JSON, reserved
  PRIMARY KEY (guild_id, feed)
);
CREATE INDEX idx_subs_channel ON guild_subscriptions (channel_id);
CREATE INDEX idx_subs_feed ON guild_subscriptions (feed);

-- Guilds (with Yoink installed) where a user has used Yoink: routes their alerts without the Guild Members intent.
CREATE TABLE user_guilds (
  discord_id TEXT NOT NULL REFERENCES users (discord_id) ON DELETE CASCADE,
  guild_id   TEXT NOT NULL,
  PRIMARY KEY (discord_id, guild_id)
);
CREATE INDEX idx_user_guilds_guild ON user_guilds (guild_id);

-- Global, deduplicated: each app is polled once however many users track it.
CREATE TABLE tracked_apps (
  app_id INTEGER PRIMARY KEY,
  name   TEXT
);

CREATE TABLE user_tracked_games (
  discord_id TEXT NOT NULL REFERENCES users (discord_id) ON DELETE CASCADE,
  app_id     INTEGER NOT NULL,
  source     TEXT NOT NULL CHECK (source IN ('wishlist', 'owned', 'manual')),
  PRIMARY KEY (discord_id, app_id, source)
);
CREATE INDEX idx_utg_app ON user_tracked_games (app_id);

CREATE TABLE alert_state_hashes (
  key        TEXT PRIMARY KEY,
  hash       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE reactions (
  message_id TEXT NOT NULL,
  discord_id TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('yoinked', 'w')),
  PRIMARY KEY (message_id, kind, discord_id)
);
CREATE INDEX idx_reactions_user ON reactions (discord_id);

CREATE TABLE reminders (
  discord_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  due_at     INTEGER NOT NULL,
  PRIMARY KEY (discord_id, message_id)
);
CREATE INDEX idx_reminders_due ON reminders (due_at);
