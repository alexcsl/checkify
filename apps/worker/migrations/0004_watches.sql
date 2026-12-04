CREATE TABLE watches (
  chat_id TEXT NOT NULL,
  mint TEXT NOT NULL,
  size_usd REAL NOT NULL,
  symbol TEXT,
  baseline_loss_pct REAL,
  baseline_verdict TEXT NOT NULL,
  last_loss_pct REAL,
  created_at INTEGER NOT NULL,
  last_checked_at INTEGER NOT NULL,
  last_alerted_at INTEGER,
  PRIMARY KEY (chat_id, mint)
);

CREATE INDEX idx_watches_checked ON watches (last_checked_at);
