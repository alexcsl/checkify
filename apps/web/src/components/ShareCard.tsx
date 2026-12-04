import { useEffect, useRef, useState } from "react";
import type { Verdict } from "@checkify/core";
import type { CheckResponse } from "../api.ts";
import { signedPct, usd, verdictLabel } from "../format.ts";

const W = 1200;
const H = 675;
const PAD = 72;
const FONT = "Archivo, 'Arial Narrow', Arial, sans-serif";
const TWEET_MAX = 280;
const URL_WEIGHT = 24;

const palette = {
  bg: "#0b1322",
  surface: "#111c30",
  ink: "#e4eaf3",
  muted: "#98a4b8",
  line: "#24324a",
  brand: "#8fa2ff",
};

const tone: Record<Verdict, string> = { holds: "#4dc79b", caution: "#eab54b", fails: "#ff7a70", insufficient: "#9aa5b6" };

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
  return `Put in ${usd(main.inUsd)}, get back ${usd(main.outUsd)} (${signedPct(-main.lossPct)})`;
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
    ? `${cashtag(result)}: put in ${usd(main.inUsd)}, get back ${usd(main.outUsd)} right now.`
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

function setFont(ctx: CanvasRenderingContext2D, weight: number, size: number, condensed = false) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  const styles = ctx as CanvasRenderingContext2D & { fontStretch?: string };
  if ("fontStretch" in styles) styles.fontStretch = condensed ? "condensed" : "normal";
}

async function loadFonts(): Promise<void> {
  if (!("fonts" in document)) return;
  const wanted = ["800 160px Archivo", "700 44px Archivo", "500 30px Archivo"];
  await Promise.race([
    Promise.all(wanted.map((f) => document.fonts.load(f))).catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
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
  ctx.strokeStyle = palette.brand;
  ctx.beginPath();
  ctx.arc(cx, cy, r, start + Math.PI * 2 * 0.855, start + Math.PI * 2 * 0.945);
  ctx.stroke();
}

export async function renderShareCard(canvas: HTMLCanvasElement, input: ShareInput): Promise<void> {
  await loadFonts();
  const { result, reason } = input;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available.");
  const color = tone[result.verdict];

  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, W, 14);
  ctx.textBaseline = "alphabetic";

  drawMark(ctx, PAD, 52, 44);
  ctx.fillStyle = palette.ink;
  setFont(ctx, 800, 34);
  ctx.fillText("Checkify", PAD + 58, 86);

  ctx.textAlign = "right";
  ctx.fillStyle = palette.muted;
  setFont(ctx, 500, 26);
  const date = new Date(result.asOf).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  ctx.fillText(`Checked ${date}`, W - PAD, 86);
  ctx.textAlign = "left";

  ctx.fillStyle = palette.muted;
  setFont(ctx, 700, 44);
  ctx.fillText(trimTo(cashtag(result), 28), PAD, 190);

  ctx.fillStyle = color;
  let size = 150;
  const word = verdictLabel[result.verdict];
  setFont(ctx, 800, size, true);
  while (ctx.measureText(word).width > W - PAD * 2 && size > 60) {
    size -= 6;
    setFont(ctx, 800, size, true);
  }
  ctx.fillText(word, PAD - 4, 190 + size * 0.95);

  let y = 190 + size * 0.95 + 76;
  ctx.fillStyle = palette.ink;
  setFont(ctx, 700, 44);
  ctx.fillText(exitLine(result) ?? "No round-trip quote right now", PAD, y);

  if (reason && result.verdict !== "holds") {
    ctx.fillStyle = palette.muted;
    setFont(ctx, 500, 30);
    for (const line of wrap(ctx, reason, W - PAD * 2, 2)) {
      y += 46;
      ctx.fillText(line, PAD, y);
    }
  }

  ctx.fillStyle = palette.line;
  ctx.fillRect(PAD, H - 92, W - PAD * 2, 2);
  setFont(ctx, 700, 26);
  ctx.fillStyle = palette.brand;
  ctx.fillText(window.location.host || "checkify", PAD, H - 46);
  ctx.textAlign = "right";
  ctx.fillStyle = palette.muted;
  setFont(ctx, 500, 26);
  ctx.fillText("Data: CoinGecko, quotes: Jupiter", W - PAD, H - 46);
  ctx.textAlign = "left";
}

type State = { kind: "closed" } | { kind: "rendering" } | { kind: "error" } | { kind: "ready"; url: string };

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
  const intent = `https://x.com/intent/post?text=${encodeURIComponent(shareText(input))}&url=${encodeURIComponent(deepLink(result.mint, requestedSize))}`;

  return (
    <section className="share" aria-label="Share this check">
      <canvas ref={canvasRef} hidden width={W} height={H} />
      {state.kind !== "ready" && (
        <button type="button" className="secondary" onClick={() => void open()} disabled={state.kind === "rendering"}>
          {state.kind === "rendering" ? "Drawing the card" : "Share"}
        </button>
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
            <a className="primary" href={state.url} download={fileName}>Download image</a>
            <a className="secondary" href={intent} target="_blank" rel="noreferrer">Post on X</a>
            <button type="button" className="buy-text" onClick={() => setState({ kind: "closed" })}>Close</button>
          </div>
          <p className="share-note">X does not attach images from a link. Download the image, then add it to the post.</p>
        </div>
      )}
    </section>
  );
}
