ALTER TABLE checks ADD COLUMN source TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('user', 'cohort'));

CREATE INDEX idx_checks_source ON checks (source, created_at);
