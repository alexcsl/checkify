import type { InsiderInfo, LaunchpadInfo, Signal } from "@checkify/core";
import { humanizeReason, shortAddress, statusLabel, utcStamp } from "../format.ts";

const bucketLabel = (key: string): string => {
  if (key === "top_10") return "Top 10";
  if (key === "rest") return "Rest";
  return key.replace("_", " to ");
};

const pct = (n: number): string => `${Math.round(n * 100) / 100}%`;
const score = (n: number | null | undefined): string => (typeof n === "number" ? String(Math.round(n)) : "-");

function launchpadText(lp: LaunchpadInfo | null): string {
  if (!lp) return "No launchpad record";
  if (lp.completed) return lp.completedAt ? `Graduated ${utcStamp(lp.completedAt)}` : "Graduated";
  if (lp.graduationPct !== null) return `On the bonding curve, ${pct(lp.graduationPct)} to graduation`;
  return "Launchpad token, not graduated";
}

function honeypotText(flag: InsiderInfo["isHoneypot"]): string {
  if (flag === true) return "Flagged by CoinGecko: holders may not be able to sell it, so the exit test fails";
  if (flag === false) return "Not flagged";
  if (flag === "unknown") return "Unknown to CoinGecko";
  return "No data";
}

function DistributionBar({ buckets }: { buckets: NonNullable<InsiderInfo["holderDistribution"]> }) {
  const total = buckets.reduce((sum, b) => sum + b.pct, 0) || 1;
  return (
    <div className="insider-dist">
      <div
        className="dist-bar"
        role="img"
        aria-label={`Holder distribution: ${buckets.map((b) => `${bucketLabel(b.bucket)} ${pct(b.pct)}`).join(", ")}`}
      >
        {buckets.map((b, i) => (
          <span key={b.bucket} className={`dist-seg seg-${i}`} style={{ width: `${(b.pct / total) * 100}%` }} />
        ))}
      </div>
      <ul className="dist-legend" aria-hidden="true">
        {buckets.map((b, i) => (
          <li key={b.bucket}>
            <span className={`dist-key seg-${i}`} />
            {bucketLabel(b.bucket)} holders <strong>{pct(b.pct)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function InsiderPanel({ insider, bundle }: { insider: InsiderInfo | null | undefined; bundle: Signal | undefined }) {
  if (!insider && !bundle) return null;
  const gt = insider?.gtScoreDetails;
  return (
    <section className="insider" aria-labelledby="insider-title">
      <h2 id="insider-title" className="section-title">Insiders and launch</h2>
      <p className="section-note">
        Context for your own judgement. Only the honeypot flag affects the verdict, through the exit test.
      </p>

      {insider?.holderDistribution && <DistributionBar buckets={insider.holderDistribution} />}

      <dl className="insider-grid">
        {insider && (
          <>
            <div>
              <dt>Developer holding</dt>
              <dd>
                {insider.developerHoldingPct !== null ? pct(insider.developerHoldingPct) : "No data"}
                {insider.developerAddress && (
                  <span className="insider-sub" title={insider.developerAddress}>Wallet {shortAddress(insider.developerAddress)}</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Holders</dt>
              <dd>{insider.holderCount !== null ? insider.holderCount.toLocaleString("en-US") : "No data"}</dd>
            </div>
            <div>
              <dt>Launchpad</dt>
              <dd>{launchpadText(insider.launchpad)}</dd>
            </div>
            <div className={insider.isHoneypot === true ? "insider-flag" : undefined}>
              <dt>Honeypot</dt>
              <dd>{honeypotText(insider.isHoneypot)}</dd>
            </div>
            <div>
              <dt>GT Score</dt>
              <dd>
                {insider.gtScore !== null ? `${Math.round(insider.gtScore)} / 100` : "No data"}
                {gt && (
                  <span className="insider-sub">
                    Pool {score(gt.pool)}, transactions {score(gt.transaction)}, creation {score(gt.creation)}, info {score(gt.info)}, holders{" "}
                    {score(gt.holders)}
                  </span>
                )}
              </dd>
            </div>
          </>
        )}
        {bundle && (
          <div className={`insider-bundle status-${bundle.status}`}>
            <dt>Launch bundle</dt>
            <dd>
              {bundle.status === "insufficient"
                ? "Not measured"
                : `${statusLabel[bundle.status]}: ${bundle.value ?? 0}% of early buy volume`}
              <span className="insider-sub">{humanizeReason(bundle.reason)}</span>
            </dd>
          </div>
        )}
      </dl>

      <p className="insider-source">
        Source: CoinGecko token info and pool trades. Powered by{" "}
        <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
          CoinGecko
        </a>
        .
      </p>
      <details className="signal-more">
        <summary>Data sources</summary>
        <ul className="source-list">
          <li>
            <span>Token info</span>
            <code>{insider?.endpoint ?? "/onchain/networks/solana/tokens/{token_address}/info"}</code>
          </li>
          {bundle && (
            <li>
              <span>Launch bundle</span>
              <code>{bundle.endpoint}</code>
            </li>
          )}
        </ul>
      </details>
    </section>
  );
}
