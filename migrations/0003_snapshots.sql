-- JSON snapshots (deals, drops, freebies, telemetry) live in D1 instead of R2:
-- D1 on Workers Free stops at its limits and never bills, R2 has no hard spending cap.
CREATE TABLE snapshots (
  name       TEXT PRIMARY KEY,
  body       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
