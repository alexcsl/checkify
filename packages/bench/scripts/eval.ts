import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { evaluate, renderMarkdown, type EvalRecord } from "../src/eval.ts";
import { repoRoot } from "../src/client.ts";
import type { CohortEntry, OutcomeLabelRecord } from "../src/types.ts";

const cohortsDir = resolve(repoRoot, "bench", "cohorts");
const records = new Map<string, EvalRecord>();
let cohorts = 0;
if (existsSync(cohortsDir)) {
  for (const dir of readdirSync(cohortsDir).sort()) {
    const full = resolve(cohortsDir, dir);
    let files: string[];
    try {
      files = readdirSync(full).filter((f) => f.endsWith(".json") && !f.startsWith("_") && !f.endsWith(".label.json"));
    } catch {
      continue;
    }
    cohorts++;
    for (const f of files) {
      const entry = JSON.parse(readFileSync(resolve(full, f), "utf8")) as CohortEntry;
      if (records.has(entry.mint)) continue;
      const labelPath = resolve(full, f.replace(/\.json$/, ".label.json"));
      const label = existsSync(labelPath) ? (JSON.parse(readFileSync(labelPath, "utf8")) as OutcomeLabelRecord).label : null;
      records.set(entry.mint, { mint: entry.mint, verdict: entry.result.verdict, label });
    }
  }
}

const report = evaluate([...records.values()]);
const generatedAt = new Date().toISOString();
const outDir = resolve(repoRoot, "bench");
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, "report.json"), JSON.stringify({ generatedAt, cohorts, ...report }, null, 2));
writeFileSync(resolve(outDir, "REPORT.md"), renderMarkdown(report, { generatedAt, cohorts }) + "\n");
console.log(
  `entries=${records.size} heldOut=${report.heldOut.entries} labelledHeldOut=${report.heldOut.labelled} falseHolds=${report.heldOut.falseHolds}`,
);
