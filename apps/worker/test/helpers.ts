import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { MarketSnapshot } from "@checkify/core";
import type { Env } from "../src/env.ts";
import type {
  BenchmarkRow, BoardRow, CheckRow, ExitQuoteRow, CheckStats, CounterName, LabelRow, LabelledCheck, PendingCheck, PublicStats, Repo, WatchRow,
} from "../src/repo.ts";

const root = resolve(import.meta.dirname, "../../..");
export const fixtureDir = join(root, "fixtures");
export const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

export const recorded = (mint: string): { sizeUsd: number; snapshot: MarketSnapshot } =>
  JSON.parse(readFileSync(join(fixtureDir, "snapshots", `${mint}.json`), "utf8"));

export const testEnv = { COINGECKO_API_KEY: "test-key", SOLANA_RPC_URL: "https://rpc.invalid" } as unknown as Env;

export interface MemoryRepo extends Repo {
  checks: (CheckRow & { id: number })[];
  labels: LabelRow[];
  cache: Map<string, { body: string; expiresAt: number }>;
  hits: Map<string, number>;
  counters: Map<CounterName, number>;
  watches: WatchRow[];
  exitQuotes: ExitQuoteRow[];
  labelAttempts: Map<number, { attempts: number; lastAttemptAt: string }>;
}

export function memoryRepo(): MemoryRepo {
  const checks: MemoryRepo["checks"] = [];
  const labels: LabelRow[] = [];
  const cache: MemoryRepo["cache"] = new Map();
  const hits: MemoryRepo["hits"] = new Map();
  const counters: MemoryRepo["counters"] = new Map();
  const watches: WatchRow[] = [];
  const exitQuotes: ExitQuoteRow[] = [];
  const labelAttempts: MemoryRepo["labelAttempts"] = new Map();
  const firstLabelled = () => {
    const seen = new Set<string>();
    const out: { check: CheckRow & { id: number }; label: LabelRow }[] = [];
    for (const c of checks.filter((x) => x.source === "cohort")) {
      const l = labels.find((x) => x.checkId === c.id);
      if (!l || seen.has(c.mint)) continue;
      seen.add(c.mint);
      out.push({ check: c, label: l });
    }
    return out;
  };
  return {
    labelAttempts,
    watches,
    exitQuotes,
    checks,
    labels,
    cache,
    hits,
    counters,
    async latestVerdicts(mints, sinceIso) {
      const latest = new Map<string, CheckRow & { id: number }>();
      for (const c of checks) {
        if (!mints.includes(c.mint) || c.createdAt < sinceIso) continue;
        const prev = latest.get(c.mint);
        if (!prev || c.id > prev.id) latest.set(c.mint, c);
      }
      const exitOf = (json: string | undefined): string | null => {
        try {
          return (JSON.parse(json ?? "") as { signals?: { id: string; status: string }[] }).signals?.find((s) => s.id === "exit_test")?.status ?? null;
        } catch {
          return null;
        }
      };
      return [...latest.values()].map((c) => ({
        mint: c.mint, verdict: c.verdict, sizeUsd: c.sizeUsd, createdAt: c.createdAt, exitStatus: exitOf(c.resultJson),
      }));
    },
    async getCachedResponse(key, nowMs) {
      const hit = cache.get(key);
      return hit && hit.expiresAt > nowMs ? hit.body : null;
    },
    async putCachedResponse(key, body, expiresAt) {
      cache.set(key, { body, expiresAt });
    },
    async countHit(ipHash, window) {
      const k = `${ipHash}:${window}`;
      hits.set(k, (hits.get(k) ?? 0) + 1);
      return hits.get(k)!;
    },
    async insertCheck(row) {
      const id = checks.length + 1;
      checks.push({ ...row, source: row.source ?? "user", id });
      return id;
    },
    async listUnlabelled(olderThanIso, newerThanIso, limit): Promise<PendingCheck[]> {
      const labelledIds = new Set(labels.map((l) => l.checkId));
      const labelledMints = new Set(checks.filter((c) => labelledIds.has(c.id)).map((c) => c.mint));
      const seen = new Set<string>();
      return checks
        .filter((c) => c.source === "cohort" && c.createdAt <= olderThanIso && c.createdAt > newerThanIso)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .filter((c) => !labelledMints.has(c.mint) && !seen.has(c.mint) && seen.add(c.mint))
        .slice(0, limit)
        .map((c) => ({
          id: c.id, mint: c.mint, sizeUsd: c.sizeUsd, priceUsd: c.priceUsd,
          topPoolAddress: c.topPoolAddress, topPoolReserveUsd: c.topPoolReserveUsd, createdAt: c.createdAt,
        }));
    },
    async insertLabel(row) {
      labels.push(row);
    },
    async listFirstLabelPerMint(): Promise<LabelledCheck[]> {
      const seen = new Set<string>();
      const out: LabelledCheck[] = [];
      for (const c of checks.filter((x) => x.source === "cohort")) {
        const l = labels.find((x) => x.checkId === c.id);
        if (!l || seen.has(c.mint)) continue;
        seen.add(c.mint);
        out.push({ mint: c.mint, verdict: c.verdict, label: l.label });
      }
      return out;
    },
    async listLabelDue(olderThanIso, newerThanIso, retryBeforeIso, limit) {
      const due = await this.listUnlabelled(olderThanIso, newerThanIso, Number.MAX_SAFE_INTEGER);
      return due
        .filter((c) => {
          const a = labelAttempts.get(c.id);
          return !a || a.lastAttemptAt <= retryBeforeIso;
        })
        .slice(0, limit);
    },
    async recordLabelAttempt(checkId, atIso) {
      const prev = labelAttempts.get(checkId);
      labelAttempts.set(checkId, { attempts: (prev?.attempts ?? 0) + 1, lastAttemptAt: atIso });
    },
    async listBenchmarkRows(): Promise<BenchmarkRow[]> {
      return firstLabelled().map(({ check: c, label: l }) => {
        let statuses: string | null = null;
        try {
          const signals = JSON.parse(c.resultJson)?.signals;
          if (Array.isArray(signals) && signals.length) statuses = signals.map((s: any) => `${s.id}:${s.status}`).join(",");
        } catch {}
        return { mint: c.mint, verdict: c.verdict, label: l.label, policyVersion: c.policyVersion, statuses, detailsJson: l.detailsJson };
      });
    },
    async countExpiredUnlabelled(olderThanIso) {
      const labelledMints = new Set(checks.filter((c) => labels.some((l) => l.checkId === c.id)).map((c) => c.mint));
      const latest = new Map<string, string>();
      for (const c of checks) {
        if (c.source !== "cohort") continue;
        if ((latest.get(c.mint) ?? "") < c.createdAt) latest.set(c.mint, c.createdAt);
      }
      return [...latest].filter(([m, at]) => at <= olderThanIso && !labelledMints.has(m)).length;
    },
    async listCohortMintsSince(sinceIso) {
      return [...new Set(checks.filter((c) => c.source === "cohort" && c.createdAt >= sinceIso).map((c) => c.mint))];
    },
    async checkStats(): Promise<CheckStats> {
      const cohort = checks.filter((c) => c.source === "cohort");
      const times = cohort.map((c) => c.createdAt).sort();
      return {
        checkDays: new Set(times.map((t) => t.slice(0, 10))).size,
        tokensSampled: new Set(cohort.map((c) => c.mint)).size,
        firstCheckAt: times[0] ?? null,
        lastCheckAt: times[times.length - 1] ?? null,
        visitorChecks: checks.length - cohort.length,
      };
    },
    async latestCohortChecks(sinceIso): Promise<BoardRow[]> {
      const latest = new Map<string, CheckRow & { id: number }>();
      for (const c of checks) {
        if (c.source !== "cohort" || c.createdAt < sinceIso) continue;
        const prev = latest.get(c.mint);
        if (!prev || c.id > prev.id) latest.set(c.mint, c);
      }
      return [...latest.values()]
        .sort((a, b) => b.id - a.id)
        .map((c) => ({
          id: c.id, mint: c.mint, sizeUsd: c.sizeUsd, verdict: c.verdict, confidence: c.confidence, resultJson: c.resultJson,
          symbol: c.symbol ?? null, name: c.name ?? null, rwaAssetType: c.rwaAssetType ?? null, createdAt: c.createdAt,
        }));
    },
    async mintHistory(mint, sinceIso, limit) {
      return checks
        .filter((c) => c.mint === mint && c.createdAt >= sinceIso)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit)
        .map((c) => ({ sizeUsd: c.sizeUsd, verdict: c.verdict, resultJson: c.resultJson, createdAt: c.createdAt }));
    },
    async insertExitQuotes(rows) {
      exitQuotes.push(...rows.map((r) => ({ ...r })));
    },
    async exitQuotesSince(mint, sinceIso, limit) {
      return exitQuotes
        .filter((q) => q.mint === mint && q.createdAt >= sinceIso)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit)
        .map((q) => ({ ...q }));
    },
    async trackableMints(sinceIso) {
      const latest = new Map<string, CheckRow & { id: number }>();
      for (const c of checks) {
        if (c.source !== "cohort" || c.createdAt < sinceIso) continue;
        const prev = latest.get(c.mint);
        if (!prev || c.id > prev.id) latest.set(c.mint, c);
      }
      return [...latest.values()].sort((a, b) => a.id - b.id).map((c) => ({ mint: c.mint, sizeUsd: c.sizeUsd }));
    },
    async bumpCounter(name) {
      counters.set(name, (counters.get(name) ?? 0) + 1);
    },
    async publicStats(): Promise<PublicStats> {
      return {
        totalChecks: checks.length,
        distinctTokens: new Set(checks.map((c) => c.mint)).size,
        cohortTokens: new Set(checks.filter((c) => c.source === "cohort").map((c) => c.mint)).size,
        labels: labels.length,
        swapsBuilt: counters.get("swaps_built") ?? 0,
        portfolioChecks: counters.get("portfolio_checks") ?? 0,
        telegramChecks: counters.get("telegram_checks") ?? 0,
        watches: watches.length,
      };
    },
    async purgeExpired(nowMs) {
      for (const [k, v] of cache) if (v.expiresAt <= nowMs) cache.delete(k);
    },
    async listWatches(chatId) {
      return watches.filter((w) => w.chatId === chatId).sort((a, b) => a.createdAt - b.createdAt).map((w) => ({ ...w }));
    },
    async countWatches() {
      return watches.length;
    },
    async upsertWatch(row) {
      const i = watches.findIndex((w) => w.chatId === row.chatId && w.mint === row.mint);
      if (i < 0) watches.push({ ...row });
      else watches[i] = { ...row, createdAt: watches[i]!.createdAt };
    },
    async deleteWatch(chatId, mint) {
      const i = watches.findIndex((w) => w.chatId === chatId && w.mint === mint);
      if (i >= 0) watches.splice(i, 1);
      return i >= 0;
    },
    async oldestWatches(limit) {
      return [...watches].sort((a, b) => a.lastCheckedAt - b.lastCheckedAt).slice(0, limit).map((w) => ({ ...w }));
    },
    async updateWatch(chatId, mint, update) {
      const w = watches.find((x) => x.chatId === chatId && x.mint === mint);
      if (w) Object.assign(w, update);
    },
  };
}
