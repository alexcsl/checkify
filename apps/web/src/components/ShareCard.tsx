import { useEffect, useRef, useState, type RefObject } from "react";
import { defaultPolicy, safeExitSize, type Verdict } from "@checkify/core";
import { blinkUrl, type CheckResponse } from "../api.ts";
import { exitFigures, humanizeReason, isQuoted, noSafeSize, noSellRoute, usd, verdictLabel } from "../format.ts";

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
  caution: "#eab54b",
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
  if (!isQuoted(main)) return `Put in ${usd(main.inUsd)}: ${noSellRoute.toLowerCase()}`;
  const f = exitFigures(main.inUsd, main.outUsd);
  return `Put in ${f.inText}, get back ${f.backText} (${f.pctText})`;
}

function trimTo(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 3);
  const space = cut.lastIndexOf(" ");
  return `${space > max / 2 ? cut.slice(0, space) : cut}...`;
}

export function shareText({ result, reason }: ShareInput): string {
  const main = result.roundTrips?.find((r) => r.multiplier === 1);
  const head = main && !isQuoted(main)
    ? `${cashtag(result)}: put in ${usd(main.inUsd)}, ${noSellRoute.toLowerCase()}.`
    : main && isQuoted(main)
    ? `${cashtag(result)}: put in ${usd(main.inUsd)}, get back ${exitFigures(main.inUsd, main.outUsd).backText} (${exitFigures(main.inUsd, main.outUsd).pctText}).`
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

function drawArrow(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.save();
  ctx.strokeStyle = palette.muted;
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 26, cy);
  ctx.lineTo(cx + 24, cy);
  ctx.moveTo(cx + 8, cy - 16);
  ctx.lineTo(cx + 26, cy);
  ctx.lineTo(cx + 8, cy + 16);
  ctx.stroke();
  ctx.restore();
}

export async function renderShareCard(canvas: HTMLCanvasElement, input: ShareInput): Promise<void> {
  await loadFonts();
  const { result } = input;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available.");
  const color = tone[result.verdict];
  const trip = result.roundTrips?.find((r) => r.multiplier === 1);
  const main = trip && isQuoted(trip) ? trip : null;
  const reasonText = input.reason
    ? humanizeReason(input.reason.trim())
    : result.verdict === "holds"
      ? "Every deciding signal passed at this trade size."
      : null;

  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = "alphabetic";

  drawMark(ctx, PAD, 44, 38);
  ctx.fillStyle = palette.ink;
  setFont(ctx, 700, 30);
  ctx.fillText("Checkify", PAD + 52, 74);
  ctx.textAlign = "right";
  ctx.fillStyle = palette.muted;
  setFont(ctx, 400, 22);
  const date = new Date(result.asOf).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  ctx.fillText(`Checked ${date}`, W - PAD, 74);
  ctx.textAlign = "left";

  setFont(ctx, 600, 38);
  ctx.fillStyle = palette.ink;
  const tag = trimTo(cashtag(result), 24);
  ctx.fillText(tag, PAD, 152);
  const tagW = ctx.measureText(tag).width;
  const label = verdictLabel[result.verdict];
  setFont(ctx, 600, 24);
  const pillW = ctx.measureText(label).width + 34;
  ctx.fillStyle = color + "26";
  roundRect(ctx, PAD + tagW + 20, 120, pillW, 44, 22);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(label, PAD + tagW + 37, 150);

  if (main) {
    ctx.fillStyle = palette.muted;
    setFont(ctx, 400, 24);
    ctx.fillText("You put in", PAD, 218);
    ctx.textAlign = "right";
    ctx.fillText("You get back", W - PAD, 218);

    const figures = exitFigures(main.inUsd, main.outUsd);
    const inText = figures.inText;
    const outText = figures.backText;
    setFont(ctx, 700, 108);
    const inW = ctx.measureText(inText).width;
    const outW = ctx.measureText(outText).width;
    ctx.fillStyle = palette.ink;
    ctx.fillText(outText, W - PAD, 318);
    ctx.textAlign = "left";
    ctx.fillStyle = palette.ink;
    ctx.fillText(inText, PAD, 318);

    const gapLeft = PAD + inW;
    const gapRight = W - PAD - outW;
    if (gapRight - gapLeft >= 76) {
      drawArrow(ctx, (gapLeft + gapRight) / 2, 282);
    }

    const barY = 352;
    const barW = W - PAD * 2;
    const kept = Math.min(Math.max(main.outUsd / main.inUsd, 0), 1);
    ctx.fillStyle = palette.fail;
    roundRect(ctx, PAD, barY, barW, 20, 10);
    ctx.fill();
    ctx.save();
    roundRect(ctx, PAD, barY, barW, 20, 10);
    ctx.clip();
    ctx.strokeStyle = palette.bg + "80";
    ctx.lineWidth = 5;
    for (let x = PAD + barW * kept - 30; x < PAD + barW + 30; x += 14) {
      ctx.beginPath();
      ctx.moveTo(x, barY + 28);
      ctx.lineTo(x + 28, barY - 8);
      ctx.stroke();
    }
    ctx.fillStyle = palette.ink;
    ctx.fillRect(PAD, barY, barW * kept, 20);
    ctx.restore();

    setFont(ctx, 600, 26);
    ctx.fillStyle = figures.tone === "pass" ? palette.muted : palette[figures.tone];
    ctx.fillText(figures.pctText, PAD, 418);
    const pctW = ctx.measureText(figures.pctText).width;
    setFont(ctx, 400, 26);
    ctx.fillStyle = palette.muted;
    const lostLead = figures.lostCents > 0 ? ", you lose " : ", nothing lost";
    ctx.fillText(lostLead, PAD + pctW, 418);
    if (figures.lostCents > 0) {
      const leadW = ctx.measureText(lostLead).width;
      setFont(ctx, 600, 26);
      ctx.fillStyle = palette.ink;
      ctx.fillText(figures.lostText, PAD + pctW + leadW, 418);
    }

    const safe = safeExitSize(result.roundTrips, defaultPolicy.exitLossPct1x.pass);
    let nextY = 462;
    if (safe) {
      const text =
        safe.kind === "below"
          ? noSafeSize(safe, result.roundTrips)
          : `${safe.kind === "above" ? `over ${usd(safe.usd)}` : `about ${usd(Math.floor(safe.usd / 10) * 10)}`} with ${safe.maxLossPct}% or less lost`;
      setFont(ctx, 400, 24);
      ctx.fillStyle = palette.muted;
      ctx.fillText(`Safe exit size: ${text}`, PAD, nextY);
      nextY += 44;
    }

    if (reasonText) {
      setFont(ctx, 500, 26);
      ctx.fillStyle = palette.ink;
      const lines = wrap(ctx, reasonText, W - PAD * 2, 2);
      lines.forEach((line, i) => ctx.fillText(line, PAD, nextY + i * 36));
    }
  } else {
    setFont(ctx, 600, 52);
    ctx.fillStyle = palette.ink;
    const head = trip ? `${usd(trip.inUsd)} in: ${noSellRoute.toLowerCase()}.` : "No round-trip quote right now.";
    const headLines = wrap(ctx, head, W - PAD * 2, 2);
    headLines.forEach((line, i) => ctx.fillText(line, PAD, 260 + i * 64));
    if (reasonText) {
      setFont(ctx, 400, 28);
      ctx.fillStyle = palette.muted;
      const lines = wrap(ctx, reasonText, W - PAD * 2, 2);
      const top = 260 + headLines.length * 64 + 20;
      lines.forEach((line, i) => ctx.fillText(line, PAD, top + i * 38));
    }
  }

  ctx.fillStyle = palette.line;
  ctx.fillRect(PAD, H - 84, W - PAD * 2, 2);
  setFont(ctx, 600, 24);
  ctx.fillStyle = palette.ink;
  ctx.fillText(window.location.host || "usecheckify.vercel.app", PAD, H - 40);
  ctx.textAlign = "right";
  ctx.fillStyle = palette.muted;
  setFont(ctx, 400, 22);
  ctx.fillText("Data provided by CoinGecko · Quotes from Jupiter", W - PAD, H - 40);
  ctx.textAlign = "left";
}

type State = { kind: "closed" } | { kind: "rendering" } | { kind: "error" } | { kind: "ready"; url: string };

function CopyLink({ href, className = "secondary" }: { href: string; className?: string }) {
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
      <button type="button" className={className} onClick={() => void copy()}>
        {copied === "done" ? "Link copied" : "Copy link"}
      </button>
      <span className="sr-only" role="status">
        {copied === "done" ? "Link copied to the clipboard." : copied === "failed" ? "Could not copy. Copy the address bar instead." : ""}
      </span>
    </>
  );
}

export interface ShareController {
  state: State;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  open: () => Promise<void>;
  close: () => void;
  fileName: string;
  blink: string | null;
  link: string;
  intent: string;
  result: CheckResponse;
}

export function useShareCard(input: ShareInput): ShareController {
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

  return {
    state,
    canvasRef,
    open,
    close: () => setState({ kind: "closed" }),
    fileName,
    blink,
    link,
    intent,
    result,
  };
}

export function ShareTriggers({ share }: { share: ShareController }) {
  return (
    <div className="share-actions">
      <CopyLink href={share.link} className="mini-btn" />
      <button
        type="button"
        className="mini-btn"
        onClick={() => (share.state.kind === "ready" ? share.close() : void share.open())}
        disabled={share.state.kind === "rendering"}
      >
        {share.state.kind === "rendering" ? "Drawing the card" : share.state.kind === "ready" ? "Hide image" : "Share image"}
      </button>
      {share.blink && (
        <a className="mini-btn" href={share.blink} target="_blank" rel="noreferrer">
          Blink
          <span className="sr-only"> (opens dial.to in a new tab)</span>
        </a>
      )}
    </div>
  );
}

export function SharePanel({ share }: { share: ShareController }) {
  const panelRef = useRef<HTMLElement>(null);
  const ready = share.state.kind === "ready";
  useEffect(() => {
    if (!ready) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    panelRef.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
  }, [ready]);
  return (
    <>
      <canvas ref={share.canvasRef} hidden width={W} height={H} />
      {share.state.kind === "error" && <p className="error-line" role="alert">Could not draw the share image in this browser.</p>}
      {share.state.kind === "ready" && (
        <section ref={panelRef} className="share share-full" aria-label="Share this check">
          <div className="share-panel">
            <img
              src={share.state.url}
              width={W}
              height={H}
              alt={`${verdictLabel[share.result.verdict]} for ${cashtag(share.result)}. ${exitLine(share.result) ?? "No round-trip quote"}.`}
            />
            <div className="share-actions">
              <CopyLink href={share.link} />
              <a className="primary" href={share.state.url} download={share.fileName}>Download image</a>
              <a className="secondary" href={share.intent} target="_blank" rel="noreferrer">Post on X</a>
              <button type="button" className="buy-text" onClick={share.close}>Close</button>
            </div>
            <p className="share-note">X does not attach images from a link. Download the image, then add it to the post.</p>
          </div>
        </section>
      )}
    </>
  );
}

export function ShareCard(input: ShareInput) {
  const share = useShareCard(input);
  return (
    <section className="share" aria-label="Share this check">
      {share.state.kind !== "ready" && <ShareTriggers share={share} />}
      <SharePanel share={share} />
    </section>
  );
}
