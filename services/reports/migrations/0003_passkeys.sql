-- Who gets in to the panel. Times are milliseconds since 1970.

CREATE TABLE passkeys (
  -- The credential's id, as the browser says it.
  id TEXT PRIMARY KEY,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);

CREATE TABLE sessions (
  -- SHA-256 of the cookie's token. The token itself is stored nowhere.
  hash TEXT PRIMARY KEY,
  passkey_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  -- When the expiry was last moved on.
  slid_at INTEGER NOT NULL,
  -- When a passkey was last checked: adding and removing one asks for a recent check.
  checked_at INTEGER NOT NULL
);

-- The challenges already answered, until they would have expired. Asking for one writes nothing.
CREATE TABLE used_challenges (
  -- Its MAC.
  id TEXT PRIMARY KEY,
  -- The request that used it: what it brings about is written for that one alone.
  taker TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX used_challenges_by_expiry ON used_challenges (expires_at);

-- At most one row: a new code takes the place of the old.
CREATE TABLE access_code (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
