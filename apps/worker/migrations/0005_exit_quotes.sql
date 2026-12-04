CREATE TABLE exit_quotes (
  mint TEXT NOT NULL,
  size_usd REAL NOT NULL,
  loss_pct REAL NOT NULL,
  out_usd REAL NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_exit_quotes_mint ON exit_quotes (mint, created_at);
