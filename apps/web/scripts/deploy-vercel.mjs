import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const PROJECT = "usecheckify";
const API = "https://api.vercel.com";
const token = process.env.VERCEL_TOKEN;
if (!token) {
  console.error("Set VERCEL_TOKEN to deploy.");
  process.exit(1);
}
const auth = { authorization: `Bearer ${token}` };

async function api(path, init = {}) {
  const res = await fetch(`${API}${path}`, { ...init, headers: { ...auth, ...init.headers } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path.split("?")[0]} failed: ${res.status} ${JSON.stringify(body.error ?? body).slice(0, 300)}`);
  return body;
}

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const dist = resolve(import.meta.dirname, "../dist");
const files = walk(dist).map((p) => ({
  file: relative(dist, p).replace(/\\/g, "/"),
  data: readFileSync(p).toString("base64"),
  encoding: "base64",
}));
const config = {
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
};
files.push({ file: "vercel.json", data: Buffer.from(JSON.stringify(config)).toString("base64"), encoding: "base64" });

try {
  const team = process.env.VERCEL_TEAM_ID ?? (await api(`/v9/projects/${PROJECT}`)).accountId;
  const scope = team?.startsWith("team_") ? `teamId=${team}` : "";
  const created = await api(`/v13/deployments?${scope}&forceNew=1&skipAutoDetectionConfirmation=1`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: PROJECT, project: PROJECT, target: "production", files, projectSettings: { framework: null } }),
  });
  console.log(`Created ${created.id} (${files.length} files), waiting for READY`);
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const s = await api(`/v13/deployments/${created.id}?${scope}`);
    if (["READY", "ERROR", "CANCELED"].includes(s.readyState)) {
      console.log(`${s.readyState}: ${(s.alias ?? []).map((a) => `https://${a}`).join(" ")}`);
      process.exit(s.readyState === "READY" ? 0 : 1);
    }
  }
  console.error("Timed out waiting for READY");
  process.exit(1);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
