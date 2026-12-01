CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS team_scores (
  team_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO team_scores (team_id, payload, updated_at) VALUES
  ('t30', '{"scores":{"b2_2":"1","b2_3":"2"},"notes":{},"teamComment":""}', '2026-12-01T00:00:00.000Z'),
  ('t47', '{"scores":{"b2_2":"2","b2_3":"2"},"notes":{"b2_2":"да все работает","b2_3":"все как задумывалось"},"teamComment":""}', '2026-12-01T00:00:00.000Z');
