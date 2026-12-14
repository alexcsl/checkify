export type CheckSource = "user" | "cohort";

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
  source?: CheckSource;
  symbol?: string | null;
  name?: string | null;
  rwaAssetType?: string | null;
}

export interface ExitQuoteRow {
  mint: string;
  sizeUsd: number;
  lossPct: number;
  outUsd: number;
  createdAt: string;
}

export interface HistoryRow {
  sizeUsd: number;
  verdict: string;
  resultJson: string;
  createdAt: string;
}

export interface BoardRow {
  id: number;
  mint: string;
  sizeUsd: number;
  verdict: string;
  confidence: string;
  resultJson: string;
  symbol: string | null;
  name: string | null;
  rwaAssetType: string | null;
  createdAt: string;
}

export type CounterName = "swaps_built" | "portfolio_checks" | "telegram_checks";

export interface PublicStats {
  totalChecks: number;
  distinctTokens: number;
  cohortTokens: number;
  labels: number;
  swapsBuilt: number;
  portfolioChecks: number;
  telegramChecks: number;
  watches: number;
}

export interface WatchRow {
  chatId: string;
  mint: string;
  sizeUsd: number;
  symbol: string | null;
  baselineLossPct: number | null;
  baselineVerdict: string;
  lastLossPct: number | null;
  createdAt: number;
  lastCheckedAt: number;
  lastAlertedAt: number | null;
}

export interface WatchUpdate {
  lastCheckedAt: number;
  lastLossPct: number | null;
  baselineLossPct: number | null;
  lastAlertedAt: number | null;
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

export interface BenchmarkRow extends LabelledCheck {
  policyVersion: string;
  statuses: string | null;
  detailsJson: string;
}

export interface CheckStats {
  checkDays: number;
  tokensSampled: number;
  firstCheckAt: string | null;
  lastCheckAt: string | null;
  visitorChecks: number;
}

export interface LatestVerdict {
  mint: string;
  verdict: string;
  sizeUsd: number;
  createdAt: string;
  exitStatus?: string | null;
}

export interface Repo {
  latestVerdicts(mints: string[], sinceIso: string): Promise<LatestVerdict[]>;
  getCachedResponse(key: string, nowMs: number): Promise<string | null>;
  putCachedResponse(key: string, body: string, expiresAtMs: number): Promise<void>;
  countHit(ipHash: string, window: number): Promise<number>;
  insertCheck(row: CheckRow): Promise<number>;
  listUnlabelled(olderThanIso: string, newerThanIso: string, limit: number): Promise<PendingCheck[]>;
  insertLabel(row: LabelRow): Promise<void>;
  listFirstLabelPerMint(): Promise<LabelledCheck[]>;
  listLabelDue(olderThanIso: string, newerThanIso: string, retryBeforeIso: string, limit: number): Promise<PendingCheck[]>;
  recordLabelAttempt(checkId: number, atIso: string): Promise<void>;
  listBenchmarkRows(): Promise<BenchmarkRow[]>;
  countExpiredUnlabelled(olderThanIso: string): Promise<number>;
  listCohortMintsSince(sinceIso: string): Promise<string[]>;
  checkStats(): Promise<CheckStats>;
  latestCohortChecks(sinceIso: string): Promise<BoardRow[]>;
  mintHistory(mint: string, sinceIso: string, limit: number): Promise<HistoryRow[]>;
  insertExitQuotes(rows: ExitQuoteRow[]): Promise<void>;
  exitQuotesSince(mint: string, sinceIso: string, limit: number): Promise<ExitQuoteRow[]>;
  trackableMints(sinceIso: string): Promise<{ mint: string; sizeUsd: number }[]>;
  bumpCounter(name: CounterName): Promise<void>;
  publicStats(): Promise<PublicStats>;
  purgeExpired(nowMs: number, windowFloor: number): Promise<void>;
  listWatches(chatId: string): Promise<WatchRow[]>;
  countWatches(): Promise<number>;
  upsertWatch(row: WatchRow): Promise<void>;
  deleteWatch(chatId: string, mint: string): Promise<boolean>;
  oldestWatches(limit: number): Promise<WatchRow[]>;
  updateWatch(chatId: string, mint: string, update: WatchUpdate): Promise<void>;
}

interface WatchDbRow {
  chat_id: string;
  mint: string;
  size_usd: number;
  symbol: string | null;
  baseline_loss_pct: number | null;
  baseline_verdict: string;
  last_loss_pct: number | null;
  created_at: number;
  last_checked_at: number;
  last_alerted_at: number | null;
}

const WATCH_COLUMNS =
  "chat_id, mint, size_usd, symbol, baseline_loss_pct, baseline_verdict, last_loss_pct, created_at, last_checked_at, last_alerted_at";

const toWatch = (r: WatchDbRow): WatchRow => ({
  chatId: r.chat_id,
  mint: r.mint,
  sizeUsd: r.size_usd,
  symbol: r.symbol,
  baselineLossPct: r.baseline_loss_pct,
  baselineVerdict: r.baseline_verdict,
  lastLossPct: r.last_loss_pct,
  createdAt: r.created_at,
  lastCheckedAt: r.last_checked_at,
  lastAlertedAt: r.last_alerted_at,
});

export function d1Repo(db: D1Database): Repo {
  return {
    async latestVerdicts(mints, sinceIso) {
      if (mints.length === 0) return [];
      const res = await db
        .prepare(
          "SELECT c.mint, c.verdict, c.size_usd, c.created_at, CASE WHEN json_valid(c.result_json) THEN (" +
            "SELECT json_extract(s.value, '$.status') FROM json_each(c.result_json, '$.signals') s " +
            "WHERE json_extract(s.value, '$.id') = 'exit_test') END AS exit_status FROM checks c WHERE c.id IN (" +
            `SELECT MAX(id) FROM checks WHERE mint IN (${mints.map(() => "?").join(", ")}) AND created_at >= ? GROUP BY mint)`,
        )
        .bind(...mints, sinceIso)
        .all<{ mint: string; verdict: string; size_usd: number; created_at: string; exit_status: string | null }>();
      return res.results.map((r) => ({
        mint: r.mint, verdict: r.verdict, sizeUsd: r.size_usd, createdAt: r.created_at, exitStatus: r.exit_status ?? null,
      }));
    },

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
            "result_json, price_usd, top_pool_address, top_pool_reserve_usd, created_at, source, symbol, name, rwa_asset_type) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          r.mint, r.sizeUsd, r.verdict, r.confidence, r.engineVersion, r.policyVersion, r.snapshotHash,
          r.resultJson, r.priceUsd, r.topPoolAddress, r.topPoolReserveUsd, r.createdAt, r.source ?? "user",
          r.symbol ?? null, r.name ?? null, r.rwaAssetType ?? null,
        )
        .run();
      return res.meta.last_row_id;
    },

    async listUnlabelled(olderThanIso, newerThanIso, limit) {
      const res = await db
        .prepare(
          "WITH candidates AS (" +
            "SELECT MIN(id) AS id FROM checks WHERE source = 'cohort' AND created_at <= ? AND created_at > ? GROUP BY mint" +
            "), labelled_mints AS (" +
            "SELECT DISTINCT c.mint FROM outcome_labels l JOIN checks c ON c.id = l.check_id" +
            ") SELECT c.id, c.mint, c.size_usd, c.price_usd, c.top_pool_address, c.top_pool_reserve_usd, c.created_at " +
            "FROM candidates cand JOIN checks c ON c.id = cand.id " +
            "LEFT JOIN labelled_mints lm ON lm.mint = c.mint " +
            "WHERE lm.mint IS NULL ORDER BY RANDOM() LIMIT ?",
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
          "WITH first_labelled AS (" +
            "SELECT MIN(c.id) AS id FROM checks c JOIN outcome_labels l ON l.check_id = c.id WHERE c.source = 'cohort' GROUP BY c.mint" +
            ") SELECT c.mint AS mint, c.verdict AS verdict, l.label AS label " +
            "FROM first_labelled fl JOIN checks c ON c.id = fl.id JOIN outcome_labels l ON l.check_id = c.id",
        )
        .all<LabelledCheck>();
      return res.results;
    },

    async listLabelDue(olderThanIso, newerThanIso, retryBeforeIso, limit) {
      const res = await db
        .prepare(
          "WITH candidates AS (" +
            "SELECT MIN(id) AS id FROM checks WHERE source = 'cohort' AND created_at <= ? AND created_at > ? GROUP BY mint" +
            "), labelled_mints AS (" +
            "SELECT DISTINCT c.mint FROM outcome_labels l JOIN checks c ON c.id = l.check_id" +
            ") SELECT c.id, c.mint, c.size_usd, c.price_usd, c.top_pool_address, c.top_pool_reserve_usd, c.created_at " +
            "FROM candidates cand JOIN checks c ON c.id = cand.id " +
            "LEFT JOIN labelled_mints lm ON lm.mint = c.mint " +
            "LEFT JOIN label_attempts a ON a.check_id = c.id AND a.last_attempt_at > ? " +
            "WHERE lm.mint IS NULL AND a.check_id IS NULL ORDER BY RANDOM() LIMIT ?",
        )
        .bind(olderThanIso, newerThanIso, retryBeforeIso, limit)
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

    async recordLabelAttempt(checkId, atIso) {
      await db
        .prepare(
          "INSERT INTO label_attempts (check_id, attempts, last_attempt_at) VALUES (?, 1, ?) " +
            "ON CONFLICT (check_id) DO UPDATE SET attempts = attempts + 1, last_attempt_at = excluded.last_attempt_at",
        )
        .bind(checkId, atIso)
        .run();
    },

    async listBenchmarkRows() {
      const res = await db
        .prepare(
          "WITH first_labelled AS (" +
            "SELECT MIN(c.id) AS id FROM checks c JOIN outcome_labels l ON l.check_id = c.id WHERE c.source = 'cohort' GROUP BY c.mint" +
            ") SELECT c.mint AS mint, c.verdict AS verdict, l.label AS label, c.policy_version AS policyVersion, " +
            "l.details_json AS detailsJson, CASE WHEN json_valid(c.result_json) THEN (" +
            "SELECT group_concat(json_extract(s.value, '$.id') || ':' || json_extract(s.value, '$.status')) " +
            "FROM json_each(c.result_json, '$.signals') s) END AS statuses " +
            "FROM first_labelled fl JOIN checks c ON c.id = fl.id JOIN outcome_labels l ON l.check_id = c.id",
        )
        .all<BenchmarkRow>();
      return res.results;
    },

    async countExpiredUnlabelled(olderThanIso) {
      const row = await db
        .prepare(
          "WITH expired AS (" +
            "SELECT mint FROM checks WHERE source = 'cohort' GROUP BY mint HAVING MAX(created_at) <= ?" +
            "), labelled_mints AS (" +
            "SELECT DISTINCT c.mint FROM outcome_labels l JOIN checks c ON c.id = l.check_id" +
            ") SELECT COUNT(*) AS n FROM expired e LEFT JOIN labelled_mints lm ON lm.mint = e.mint WHERE lm.mint IS NULL",
        )
        .bind(olderThanIso)
        .first<{ n: number }>();
      return row?.n ?? 0;
    },

    async listCohortMintsSince(sinceIso) {
      const res = await db
        .prepare("SELECT DISTINCT mint FROM checks WHERE source = 'cohort' AND created_at >= ?")
        .bind(sinceIso)
        .all<{ mint: string }>();
      return res.results.map((r) => r.mint);
    },

    async checkStats() {
      const row = await db
        .prepare(
          "SELECT COUNT(DISTINCT CASE WHEN source = 'cohort' THEN substr(created_at, 1, 10) END) AS days, " +
            "COUNT(DISTINCT CASE WHEN source = 'cohort' THEN mint END) AS tokens, " +
            "MIN(CASE WHEN source = 'cohort' THEN created_at END) AS first, " +
            "MAX(CASE WHEN source = 'cohort' THEN created_at END) AS last, " +
            "SUM(source = 'user') AS visitors FROM checks",
        )
        .first<{ days: number; tokens: number; first: string | null; last: string | null; visitors: number | null }>();
      return {
        checkDays: row?.days ?? 0,
        tokensSampled: row?.tokens ?? 0,
        firstCheckAt: row?.first ?? null,
        lastCheckAt: row?.last ?? null,
        visitorChecks: row?.visitors ?? 0,
      };
    },

    async mintHistory(mint, sinceIso, limit) {
      const res = await db
        .prepare(
          "SELECT size_usd, verdict, result_json, created_at FROM checks WHERE mint = ? AND created_at >= ? ORDER BY created_at DESC LIMIT ?",
        )
        .bind(mint, sinceIso, limit)
        .all<{ size_usd: number; verdict: string; result_json: string; created_at: string }>();
      return res.results.map((r) => ({ sizeUsd: r.size_usd, verdict: r.verdict, resultJson: r.result_json, createdAt: r.created_at }));
    },
    async insertExitQuotes(rows) {
      if (rows.length === 0) return;
      const stmt = db.prepare("INSERT INTO exit_quotes (mint, size_usd, loss_pct, out_usd, created_at) VALUES (?, ?, ?, ?, ?)");
      await db.batch(rows.map((row) => stmt.bind(row.mint, row.sizeUsd, row.lossPct, row.outUsd, row.createdAt)));
    },
    async exitQuotesSince(mint, sinceIso, limit) {
      const res = await db
        .prepare(
          "SELECT mint, size_usd, loss_pct, out_usd, created_at FROM exit_quotes WHERE mint = ? AND created_at >= ? ORDER BY created_at DESC LIMIT ?",
        )
        .bind(mint, sinceIso, limit)
        .all<{ mint: string; size_usd: number; loss_pct: number; out_usd: number; created_at: string }>();
      return res.results.map((r) => ({ mint: r.mint, sizeUsd: r.size_usd, lossPct: r.loss_pct, outUsd: r.out_usd, createdAt: r.created_at }));
    },
    async trackableMints(sinceIso) {
      const res = await db
        .prepare(
          "SELECT mint, size_usd FROM checks WHERE id IN (SELECT MAX(id) FROM checks WHERE source = 'cohort' AND created_at >= ? GROUP BY mint) ORDER BY id",
        )
        .bind(sinceIso)
        .all<{ mint: string; size_usd: number }>();
      return res.results.map((r) => ({ mint: r.mint, sizeUsd: r.size_usd }));
    },
    async latestCohortChecks(sinceIso) {
      const res = await db
        .prepare(
          "SELECT id, mint, size_usd, verdict, confidence, result_json, symbol, name, rwa_asset_type, created_at FROM checks " +
            "WHERE id IN (SELECT MAX(id) FROM checks WHERE source = 'cohort' AND created_at >= ? GROUP BY mint) ORDER BY id DESC",
        )
        .bind(sinceIso)
        .all<{
          id: number; mint: string; size_usd: number; verdict: string; confidence: string; result_json: string;
          symbol: string | null; name: string | null; rwa_asset_type: string | null; created_at: string;
        }>();
      return res.results.map((r) => ({
        id: r.id,
        mint: r.mint,
        sizeUsd: r.size_usd,
        verdict: r.verdict,
        confidence: r.confidence,
        resultJson: r.result_json,
        symbol: r.symbol,
        name: r.name,
        rwaAssetType: r.rwa_asset_type,
        createdAt: r.created_at,
      }));
    },

    async bumpCounter(name) {
      await db
        .prepare("INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT (name) DO UPDATE SET value = value + 1")
        .bind(name)
        .run();
    },

    async publicStats() {
      const row = await db
        .prepare(
          "SELECT COUNT(*) AS checks, COUNT(DISTINCT mint) AS tokens, " +
            "COUNT(DISTINCT CASE WHEN source = 'cohort' THEN mint END) AS cohort, " +
            "(SELECT COUNT(*) FROM outcome_labels) AS labels, " +
            "(SELECT value FROM counters WHERE name = 'swaps_built') AS swaps, " +
            "(SELECT value FROM counters WHERE name = 'portfolio_checks') AS portfolios, " +
            "(SELECT value FROM counters WHERE name = 'telegram_checks') AS telegram, " +
            "(SELECT COUNT(*) FROM watches) AS watches FROM checks",
        )
        .first<{
          checks: number; tokens: number; cohort: number; labels: number; swaps: number | null; portfolios: number | null;
          telegram: number | null; watches: number;
        }>();
      return {
        totalChecks: row?.checks ?? 0,
        distinctTokens: row?.tokens ?? 0,
        cohortTokens: row?.cohort ?? 0,
        labels: row?.labels ?? 0,
        swapsBuilt: row?.swaps ?? 0,
        portfolioChecks: row?.portfolios ?? 0,
        telegramChecks: row?.telegram ?? 0,
        watches: row?.watches ?? 0,
      };
    },

    async purgeExpired(nowMs, windowFloor) {
      await db.batch([
        db.prepare("DELETE FROM response_cache WHERE expires_at <= ?").bind(nowMs),
        db.prepare("DELETE FROM rate_limits WHERE window < ?").bind(windowFloor),
        db.prepare("DELETE FROM exit_quotes WHERE created_at < ?").bind(new Date(nowMs - 8 * 86_400_000).toISOString()),
      ]);
    },

    async listWatches(chatId) {
      const res = await db
        .prepare(`SELECT ${WATCH_COLUMNS} FROM watches WHERE chat_id = ? ORDER BY created_at`)
        .bind(chatId)
        .all<WatchDbRow>();
      return res.results.map(toWatch);
    },

    async countWatches() {
      const row = await db.prepare("SELECT COUNT(*) AS n FROM watches").first<{ n: number }>();
      return row?.n ?? 0;
    },

    async upsertWatch(w) {
      await db
        .prepare(
          `INSERT INTO watches (${WATCH_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ` +
            "ON CONFLICT (chat_id, mint) DO UPDATE SET size_usd = excluded.size_usd, symbol = excluded.symbol, " +
            "baseline_loss_pct = excluded.baseline_loss_pct, baseline_verdict = excluded.baseline_verdict, " +
            "last_loss_pct = excluded.last_loss_pct, last_checked_at = excluded.last_checked_at, last_alerted_at = excluded.last_alerted_at",
        )
        .bind(
          w.chatId, w.mint, w.sizeUsd, w.symbol, w.baselineLossPct, w.baselineVerdict, w.lastLossPct,
          w.createdAt, w.lastCheckedAt, w.lastAlertedAt,
        )
        .run();
    },

    async deleteWatch(chatId, mint) {
      const res = await db.prepare("DELETE FROM watches WHERE chat_id = ? AND mint = ?").bind(chatId, mint).run();
      return (res.meta.changes ?? 0) > 0;
    },

    async oldestWatches(limit) {
      const res = await db
        .prepare(`SELECT ${WATCH_COLUMNS} FROM watches ORDER BY last_checked_at LIMIT ?`)
        .bind(limit)
        .all<WatchDbRow>();
      return res.results.map(toWatch);
    },

    async updateWatch(chatId, mint, u) {
      await db
        .prepare(
          "UPDATE watches SET last_checked_at = ?, last_loss_pct = ?, baseline_loss_pct = ?, last_alerted_at = ? " +
            "WHERE chat_id = ? AND mint = ?",
        )
        .bind(u.lastCheckedAt, u.lastLossPct, u.baselineLossPct, u.lastAlertedAt, chatId, mint)
        .run();
    },
  };
}
