// Registers the Telegram webhook and bot commands for @Checkify_SOL_Bot.
// Reads TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET from apps/worker/.dev.vars and never prints them.
// Usage: node scripts/set-telegram-webhook.mjs [webhook-url]
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_URL = "https://checkify.checkify-worker.workers.dev/telegram/webhook";
const url = process.argv[2] ?? DEFAULT_URL;

const varsPath = join(dirname(fileURLToPath(import.meta.url)), "..", ".dev.vars");
const vars = {};
for (const line of readFileSync(varsPath, "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) vars[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
}
const token = vars.TELEGRAM_BOT_TOKEN;
const secret = vars.TELEGRAM_WEBHOOK_SECRET;
if (!token || !secret) {
  console.error("TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET must be set in apps/worker/.dev.vars");
  process.exit(1);
}

async function call(method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload ?? {}),
  });
  const body = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
  if (!body.ok) throw new Error(`${method} failed: ${body.description ?? res.status}`);
  return body.result;
}

await call("setWebhook", {
  url,
  secret_token: secret,
  allowed_updates: ["message", "callback_query"],
  drop_pending_updates: true,
});
console.log(`setWebhook ok: ${url}`);

await call("setMyCommands", {
  commands: [
    { command: "check", description: "Exit cost and verdict: /check <mint> [size]" },
    { command: "watch", description: "Alert me when the exit cost rises" },
    { command: "unwatch", description: "Stop alerts for a token" },
    { command: "list", description: "Show my watches" },
    { command: "help", description: "What Checkify does" },
  ],
});
console.log("setMyCommands ok");

const info = await call("getWebhookInfo");
const safe = {
  url: info.url,
  has_custom_certificate: info.has_custom_certificate,
  pending_update_count: info.pending_update_count,
  allowed_updates: info.allowed_updates,
  max_connections: info.max_connections,
  ip_address: info.ip_address,
  last_error_date: info.last_error_date,
  last_error_message: info.last_error_message,
};
console.log(JSON.stringify(safe, null, 2));
