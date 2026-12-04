import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const PROJECT = "usecheckify";
const token = process.env.VERCEL_TOKEN;
if (!token) {
  console.error("Set VERCEL_TOKEN to deploy.");
  process.exit(1);
}

const dist = resolve(import.meta.dirname, "../dist");
const root = mkdtempSync(join(tmpdir(), "checkify-vercel-"));
const dir = join(root, PROJECT);
cpSync(dist, dir, { recursive: true });
writeFileSync(
  join(dir, "vercel.json"),
  JSON.stringify({
    headers: [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
    ],
  }),
);

const run = spawnSync("npx", ["--yes", "vercel@latest", "deploy", "--prod", "--yes", "--token", token], {
  cwd: dir,
  stdio: "inherit",
  shell: process.platform === "win32",
});
try {
  rmSync(root, { recursive: true, force: true });
} catch {}
process.exit(run.status ?? 1);
