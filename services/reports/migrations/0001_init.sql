-- Times are milliseconds since 1970.

CREATE TABLE invitations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  -- SHA-256 of the normalised code. The code itself is stored nowhere.
  code_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  last_used_at INTEGER
);

-- One row for each report a client started, made before anything goes to GitHub.
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  invitation_id INTEGER NOT NULL REFERENCES invitations (id),
  key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  -- While in the future, one request is working on this report.
  lease_until INTEGER NOT NULL DEFAULT 0,
  -- Set before the issue is asked for: from then on a retry looks for it first.
  issue_tried INTEGER NOT NULL DEFAULT 0,
  issue_number INTEGER,
  UNIQUE (invitation_id, key)
);

CREATE INDEX reports_by_invitation ON reports (invitation_id, created_at);
