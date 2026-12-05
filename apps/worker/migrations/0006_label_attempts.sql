CREATE TABLE label_attempts (
  check_id INTEGER PRIMARY KEY REFERENCES checks (id),
  attempts INTEGER NOT NULL DEFAULT 1,
  last_attempt_at TEXT NOT NULL
);
