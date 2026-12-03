export interface CheckRow {
  mint: string;
  sizeUsd: number;
  verdict: string;
  confidence: string;
  engineVersion: string;
  policyVersion: string;
  snapshotHash: string;
  resultJson: string;
  priceUsd: number | null;
  topPoolAddress: string | null;
  topPoolReserveUsd: number | null;
  createdAt: string;
}

export interface PendingCheck {
  id: number;
  mint: string;
  sizeUsd: number;
  priceUsd: number | null;
  topPoolAddress: string | null;
  topPoolReserveUsd: number | null;
  createdAt: string;
}

export interface LabelRow {
  checkId: number;
  labelledAt: string;
  label: "good" | "bad";
  drawdownPct: number | null;
  liquidityChangePct: number | null;
  detailsJson: string;
}

export interface LabelledCheck {
  mint: string;
  verdict: string;
  label: "good" | "bad";
}

export interface CheckStats {
  checkDays: number;
  firstCheckAt: string | null;
}

export interface Repo {
  getCachedResponse(key: string, nowMs: number): Promise<string | null>;
  putCachedResponse(key: string, body: string, expiresAtMs: number): Promise<void>;
  countHit(ipHash: string, window: number): Promise<number>;
  insertCheck(row: CheckRow): Promise<number>;
  listUnlabelled(olderThanIso: string, newerThanIso: string, limit: number): Promise<PendingCheck[]>;
  insertLabel(row: LabelRow): Promise<void>;
  listFirstLabelPerMint(): Promise<LabelledCheck[]>;
  checkStats(): Promise<CheckStats>;
  purgeExpired(nowMs: number, windowFloor: number): Promise<void>;
}

export function d1Repo(db: D1Database): Repo {
  return {
    async getCachedResponse(key, nowMs) {
      const row = await db
        .prepare("SELECT body FROM response_cache WHERE cache_key = ? AND expires_at > ?")
        .bind(key, nowMs)
        .first<{ body: string }>();
      return row?.body ?? null;
    },

    async putCachedResponse(key, body, expiresAtMs) {
      await db
        .prepare(
          "INSERT INTO response_cache (cache_key, body, expires_at) VALUES (?, ?, ?) " +
            "ON CONFLICT (cache_key) DO UPDATE SET body = excluded.body, expires_at = excluded.expires_at",
        )
        .bind(key, body, expiresAtMs)
        .run();
    },

    async countHit(ipHash, window) {
      const row = await db
        .prepare(
          "INSERT INTO rate_limits (ip_hash, window, hits) VALUES (?, ?, 1) " +
            "ON CONFLICT (ip_hash, window) DO UPDATE SET hits = hits + 1 RETURNING hits",
        )
        .bind(ipHash, window)
        .first<{ hits: number }>();
      return row?.hits ?? 1;
    },

    async insertCheck(r) {
      const res = await db
        .prepare(
          "INSERT INTO checks (mint, size_usd, verdict, confidence, engine_version, policy_version, snapshot_hash, " +
            "result_json, price_usd, top_pool_address, top_pool_reserve_usd, created_at) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          r.mint, r.sizeUsd, r.verdict, r.confidence, r.engineVersion, r.policyVersion, r.snapshotHash,
          r.resultJson, r.priceUsd, r.topPoolAddress, r.topPoolReserveUsd, r.createdAt,
        )
        .run();
      return res.meta.last_row_id;
    },

    async listUnlabelled(olderThanIso, newerThanIso, limit) {
      const res = await db
        .prepare(
          "SELECT c.id, c.mint, c.size_usd, c.price_usd, c.top_pool_address, c.top_pool_reserve_usd, c.created_at " +
            "FROM checks c WHERE c.id IN (" +
            "SELECT MIN(id) FROM checks WHERE created_at <= ? AND created_at > ? GROUP BY mint) " +
            "AND NOT EXISTS (SELECT 1 FROM outcome_labels l JOIN checks c2 ON c2.id = l.check_id WHERE c2.mint = c.mint) " +
            "ORDER BY RANDOM() LIMIT ?",
        )
        .bind(olderThanIso, newerThanIso, limit)
        .all<{
          id: number; mint: string; size_usd: number; price_usd: number | null;
          top_pool_address: string | null; top_pool_reserve_usd: number | null; created_at: string;
        }>();
      return res.results.map((r) => ({
        id: r.id,
        mint: r.mint,
        sizeUsd: r.size_usd,
        priceUsd: r.price_usd,
        topPoolAddress: r.top_pool_address,
        topPoolReserveUsd: r.top_pool_reserve_usd,
        createdAt: r.created_at,
      }));
    },

    async insertLabel(r) {
      await db
        .prepare(
          "INSERT OR IGNORE INTO outcome_labels (check_id, labelled_at, label, drawdown_pct, liquidity_change_pct, details_json) " +
            "VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(r.checkId, r.labelledAt, r.label, r.drawdownPct, r.liquidityChangePct, r.detailsJson)
        .run();
    },

    async listFirstLabelPerMint() {
      const res = await db
        .prepare(
          "SELECT c.mint AS mint, c.verdict AS verdict, l.label AS label FROM checks c " +
            "JOIN outcome_labels l ON l.check_id = c.id " +
            "WHERE c.id = (SELECT MIN(c2.id) FROM checks c2 JOIN outcome_labels l2 ON l2.check_id = c2.id WHERE c2.mint = c.mint)",
        )
        .all<LabelledCheck>();
      return res.results;
    },

    async checkStats() {
      const row = await db
        .prepare("SELECT COUNT(DISTINCT substr(created_at, 1, 10)) AS days, MIN(created_at) AS first FROM checks")
        .first<{ days: number; first: string | null }>();
      return { checkDays: row?.days ?? 0, firstCheckAt: row?.first ?? null };
    },

    async purgeExpired(nowMs, windowFloor) {
      await db.batch([
        db.prepare("DELETE FROM response_cache WHERE expires_at <= ?").bind(nowMs),
        db.prepare("DELETE FROM rate_limits WHERE window < ?").bind(windowFloor),
      ]);
    },
  };
}
