import { useEffect, useRef, useState } from "react";
import { defaultPolicy, safeExitSize, type Verdict } from "@checkify/core";
import { blinkUrl, type CheckResponse } from "../api.ts";
import { backUsd, lossUsd, signedPct, usd, verdictLabel } from "../format.ts";

const W = 1200;
const H = 675;
const PAD = 72;
const FONT = "Geist, system-ui, -apple-system, 'Segoe UI', sans-serif";
const MONO = "'Geist Mono', ui-monospace, Consolas, monospace";
const TWEET_MAX = 280;
const URL_WEIGHT = 24;

const palette = {
  bg: "#0e0e10",
  surface: "#161619",
  ink: "#ececef",
  muted: "#a1a1aa",
  line: "#2a2a2f",
  pass: "#4dc79b",
  fail: "#ff7a70",
};

const tone: Record<Verdict, string> = { holds: "#4dc79b", caution: "#eab54b", fails: "#ff7a70", insufficient: "#a1a1aa" };

export interface ShareInput {
  result: CheckResponse;
  requestedSize: number;
  reason: string | null;
}

function cashtag(result: CheckResponse): string {
  const s = result.token?.symbol?.replace(/^\$/, "");
  return s ? `$${s}` : `${result.mint.slice(0, 4)}...${result.mint.slice(-4)}`;
}

export function deepLink(mint: string, size: number): string {
  return `${window.location.origin}${window.location.pathname}#/?mint=${encodeURIComponent(mint)}&size=${size}`;
}

function exitLine(result: CheckResponse): string | null {
  const main = result.roundTrips?.find((r) => r.multiplier === 1);
  if (!main) return null;
  return `Put in ${usd(main.inUsd)}, get back ${backUsd(main.outUsd, main.inUsd)} (${signedPct(-main.lossPct)})`;
}

function trimTo(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 3);
  const space = cut.lastIndexOf(" ");
  return `${space > max / 2 ? cut.slice(0, space) : cut}...`;
}

export function shareText({ result, reason }: ShareInput): string {
  const main = result.roundTrips?.find((r) => r.multiplier === 1);
  const head = main
    ? `${cashtag(result)}: put in ${usd(main.inUsd)}, get back ${backUsd(main.outUsd, main.inUsd)} (${signedPct(-main.lossPct)}).`
    : `${cashtag(result)}: no round-trip quote right now.`;
  const tail = "Checked with Checkify, data @coingecko_api";
  const verdict = verdictLabel[result.verdict];
  const budget = TWEET_MAX - URL_WEIGHT - head.length - tail.length - verdict.length - 6;
  const why = result.verdict === "holds" || !reason ? "every deciding signal passed at this size" : reason.replace(/\.+$/, "");
  return `${head} ${verdict}: ${trimTo(why, Math.max(20, budget))}. ${tail}`;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next;
      continue;
    }
    lines.push(line);
    line = word;
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && words.join(" ") !== lines.join(" ")) {
    let last = lines[maxLines - 1]!;
    while (last.length > 1 && ctx.measureText(`${last}...`).width > maxWidth) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last.replace(/[\s,;:.]+$/, "")}...`;
  }
  return lines;
}

function setFont(ctx: CanvasRenderingContext2D, weight: number, size: number, mono = false) {
  ctx.font = `${weight} ${size}px ${mono ? MONO : FONT}`;
}

async function loadFonts(): Promise<void> {
  if (!("fonts" in document)) return;
  const wanted = ["700 120px Geist", "600 40px Geist", "400 28px Geist", "600 28px 'Geist Mono'"];
  await Promise.race([
    Promise.all(wanted.map((f) => document.fonts.load(f))).catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const r = (size * 10) / 32;
  const cx = x + size / 2;
  const cy = y + size / 2;
  ctx.lineWidth = (size * 3.4) / 32;
  ctx.lineCap = "butt";
  const start = -Math.PI / 2;
  ctx.strokeStyle = palette.ink;
  ctx.beginPath();
  ctx.arc(cx, cy, r, start, start + Math.PI * 2 * 0.8);
  ctx.stroke();
  ctx.strokeStyle = palette.pass;
  ctx.beginPath();
  ctx.arc(cx, cy, r, start + Math.PI * 2 * 0.855, start + Math.PI * 2 * 0.945);
  ctx.stroke();
}

export async function renderShareCard(canvas: HTMLCanvasElement, input: ShareInput): Promise<void> {
  await loadFonts();
  const { result } = input;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available.");
  const color = tone[result.verdict];
  const main = result.roundTrips?.find((r) => r.multiplier === 1);

  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = "alphabetic";

  drawMark(ctx, PAD, 52, 40);
  ctx.fillStyle = palette.ink;
  setFont(ctx, 700, 32);
  ctx.fillText("Checkify", PAD + 54, 83);
  ctx.textAlign = "right";
  ctx.fillStyle = palette.muted;
  setFont(ctx, 400, 24);
  const date = new Date(result.asOf).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  ctx.fillText(`Checked ${date}`, W - PAD, 83);
  ctx.textAlign = "left";

  setFont(ctx, 600, 40);
  ctx.fillStyle = palette.ink;
  const tag = trimTo(cashtag(result), 24);
  ctx.fillText(tag, PAD, 184);
  const tagW = ctx.measureText(tag).width;
  const label = verdictLabel[result.verdict];
  setFont(ctx, 600, 26);
  const pillW = ctx.measureText(label).width + 36;
  ctx.fillStyle = color + "26";
  roundRect(ctx, PAD + tagW + 20, 150, pillW, 46, 23);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(label, PAD + tagW + 38, 182);

  if (main) {
    ctx.fillStyle = palette.muted;
    setFont(ctx, 400, 26);
    ctx.fillText("You put in", PAD, 262);
    ctx.textAlign = "right";
    ctx.fillText("You get back", W - PAD, 262);
    setFont(ctx, 700, 120);
    ctx.fillStyle = color;
    ctx.fillText(backUsd(main.outUsd, main.inUsd), W - PAD, 372);
    ctx.textAlign = "left";
    ctx.fillStyle = palette.ink;
    ctx.fillText(usd(main.inUsd), PAD, 372);

    const barY = 412;
    const barW = W - PAD * 2;
    const kept = Math.min(Math.max(main.outUsd / main.inUsd, 0), 1);
    ctx.fillStyle = palette.fail;
    roundRect(ctx, PAD, barY, barW, 22, 11);
    ctx.fill();
    ctx.save();
    roundRect(ctx, PAD, barY, barW, 22, 11);
    ctx.clip();
    ctx.strokeStyle = palette.bg + "80";
    ctx.lineWidth = 5;
    for (let x = PAD + barW * kept - 30; x < PAD + barW + 30; x += 14) {
      ctx.beginPath();
      ctx.moveTo(x, barY + 30);
      ctx.lineTo(x + 30, barY - 8);
      ctx.stroke();
    }
    ctx.fillStyle = palette.ink;
    ctx.fillRect(PAD, barY, barW * kept, 22);
    ctx.restore();

    setFont(ctx, 400, 28);
    ctx.fillStyle = palette.muted;
    ctx.fillText("Round-trip cost ", PAD, 486);
    const costX = PAD + ctx.measureText("Round-trip cost ").width;
    setFont(ctx, 600, 28);
    ctx.fillStyle = palette.ink;
    ctx.fillText(lossUsd(main.inUsd, main.outUsd), costX, 486);
    ctx.textAlign = "right";
    setFont(ctx, 600, 28, true);
    ctx.fillStyle = color;
    ctx.fillText(signedPct(-main.lossPct), W - PAD, 486);
    ctx.textAlign = "left";

    const safe = safeExitSize(result.roundTrips, defaultPolicy.exitLossPct1x.pass);
    if (safe) {
      const text =
        safe.kind === "below"
          ? `None. Even ${usd(safe.usd)} loses more than ${safe.maxLossPct}%.`
          : `${safe.kind === "above" ? `over ${usd(safe.usd)}` : `about ${usd(Math.floor(safe.usd / 10) * 10)}`} with ${safe.maxLossPct}% or less lost`;
      setFont(ctx, 400, 28);
      ctx.fillStyle = palette.muted;
      ctx.fillText(`Safe exit size ${text}`, PAD, 532);
    }
  } else {
    setFont(ctx, 600, 56);
    ctx.fillStyle = palette.ink;
    ctx.fillText("No round-trip quote right now.", PAD, 340);
  }

  ctx.fillStyle = palette.line;
  ctx.fillRect(PAD, H - 92, W - PAD * 2, 2);
  setFont(ctx, 600, 26);
  ctx.fillStyle = palette.ink;
  ctx.fillText(window.location.host || "usecheckify.vercel.app", PAD, H - 46);
  ctx.textAlign = "right";
  ctx.fillStyle = palette.muted;
  setFont(ctx, 400, 24);
  ctx.fillText("Data: CoinGecko. Quotes: Jupiter.", W - PAD, H - 46);
  ctx.textAlign = "left";
}

type State = { kind: "closed" } | { kind: "rendering" } | { kind: "error" } | { kind: "ready"; url: string };

function CopyLink({ href }: { href: string }) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  useEffect(() => {
    if (copied === "idle") return;
    const id = window.setTimeout(() => setCopied("idle"), 2400);
    return () => window.clearTimeout(id);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(href);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }
  return (
    <>
      <button type="button" className="secondary" onClick={() => void copy()}>
        {copied === "done" ? "Link copied" : "Copy link"}
      </button>
      <span className="sr-only" role="status">
        {copied === "done" ? "Link copied to the clipboard." : copied === "failed" ? "Could not copy. Copy the address bar instead." : ""}
      </span>
    </>
  );
}

export function ShareCard(input: ShareInput) {
  const [state, setState] = useState<State>({ kind: "closed" });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  useEffect(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setState({ kind: "closed" });
  }, [input.result]);

  async function open() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setState({ kind: "rendering" });
    try {
      await renderShareCard(canvas, input);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("no blob");
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = URL.createObjectURL(blob);
      setState({ kind: "ready", url: urlRef.current });
    } catch {
      setState({ kind: "error" });
    }
  }

  const { result, requestedSize } = input;
  const symbol = (result.token?.symbol ?? result.mint.slice(0, 6)).replace(/[^A-Za-z0-9_-]/g, "");
  const fileName = `checkify-${symbol || "token"}-${result.asOf.slice(0, 10)}.png`;
  const blink = blinkUrl(result.mint, requestedSize);
  const link = deepLink(result.mint, requestedSize);
  const intent = `https://x.com/intent/post?text=${encodeURIComponent(shareText(input))}&url=${encodeURIComponent(link)}`;

  return (
    <section className="share" aria-label="Share this check">
      <canvas ref={canvasRef} hidden width={W} height={H} />
      {state.kind !== "ready" && (
        <div className="share-actions">
          <CopyLink href={link} />
          <button type="button" className="secondary" onClick={() => void open()} disabled={state.kind === "rendering"}>
            {state.kind === "rendering" ? "Drawing the card" : "Share image"}
          </button>
        </div>
      )}
      {state.kind === "error" && <p className="error-line" role="alert">Could not draw the share image in this browser.</p>}
      {state.kind === "ready" && (
        <div className="share-panel">
          <img
            src={state.url}
            width={W}
            height={H}
            alt={`${verdictLabel[result.verdict]} for ${cashtag(result)}. ${exitLine(result) ?? "No round-trip quote"}.`}
          />
          <div className="share-actions">
            <CopyLink href={link} />
            <a className="primary" href={state.url} download={fileName}>Download image</a>
            <a className="secondary" href={intent} target="_blank" rel="noreferrer">Post on X</a>
            {blink && (
              <a className="secondary" href={blink} target="_blank" rel="noreferrer">
                Open as Blink
                <span className="sr-only"> (opens dial.to in a new tab)</span>
              </a>
            )}
            <button type="button" className="buy-text" onClick={() => setState({ kind: "closed" })}>Close</button>
          </div>
          <p className="share-note">X does not attach images from a link. Download the image, then add it to the post.</p>
        </div>
      )}
    </section>
  );
}
