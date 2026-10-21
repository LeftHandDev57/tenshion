CREATE TABLE IF NOT EXISTS sessions (
  code        TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  closed      INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS submissions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL REFERENCES sessions(code) ON DELETE CASCADE,
  skey        TEXT NOT NULL,
  name        TEXT NOT NULL,
  received_at TEXT NOT NULL,
  body        TEXT NOT NULL,
  UNIQUE (code, skey)
);
CREATE INDEX IF NOT EXISTS submissions_code ON submissions(code);
