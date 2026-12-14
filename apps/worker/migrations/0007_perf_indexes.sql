CREATE INDEX IF NOT EXISTS idx_response_cache_expires ON response_cache (expires_at);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits (window);
CREATE INDEX IF NOT EXISTS idx_exit_quotes_created ON exit_quotes (created_at);
