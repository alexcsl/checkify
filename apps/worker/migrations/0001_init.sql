CREATE TABLE checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mint TEXT NOT NULL,
  size_usd REAL NOT NULL,
  verdict TEXT NOT NULL,
  confidence TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  snapshot_hash TEXT NOT NULL,
  result_json TEXT NOT NULL,
  price_usd REAL,
  top_pool_address TEXT,
  top_pool_reserve_usd REAL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_checks_created_at ON checks (created_at);
CREATE INDEX idx_checks_mint ON checks (mint, created_at);

CREATE TABLE outcome_labels (
  check_id INTEGER PRIMARY KEY REFERENCES checks (id),
  labelled_at TEXT NOT NULL,
  label TEXT NOT NULL CHECK (label IN ('good', 'bad')),
  drawdown_pct REAL,
  liquidity_change_pct REAL,
  details_json TEXT NOT NULL
);

CREATE TABLE response_cache (
  cache_key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE rate_limits (
  ip_hash TEXT NOT NULL,
  window INTEGER NOT NULL,
  hits INTEGER NOT NULL,
  PRIMARY KEY (ip_hash, window)
);
