import type { InsiderInfo, LaunchpadInfo, Signal } from "@checkify/core";
import { humanizeReason, shortAddress, statusLabel, terms, utcStamp } from "../format.ts";
import { Term } from "./Term.tsx";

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
  if (lp.graduationPct !== null) return `Bonding curve: ${pct(lp.graduationPct)}`;
  return "Launchpad token, not graduated";
}

function honeypotText(flag: InsiderInfo["isHoneypot"]): string {
  if (flag === true) return "CoinGecko warns you may not be able to sell.";
  if (flag === false || flag === "unknown") return "Not flagged";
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
  const top10 = insider?.holderDistribution?.find((b) => b.bucket === "top_10")?.pct ?? null;
  return (
    <section className="insider" aria-labelledby="insider-title">
      <h3 id="insider-title" className="sub-title">Holders and launch</h3>
      <p className="section-note">For context. Only the honeypot flag changes the verdict.</p>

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
              <dt><Term label="Top 10 holders" text={terms.insiders} /></dt>
              <dd>{top10 !== null ? pct(top10) : "No data"}</dd>
            </div>
            <div>
              <dt>Holders</dt>
              <dd>{insider.holderCount !== null ? insider.holderCount.toLocaleString("en-US") : "No data"}</dd>
            </div>
            <div>
              <dt>Launchpad</dt>
              <dd>{launchpadText(insider.launchpad)}</dd>
            </div>
            <div className={insider.isHoneypot === true ? "insider-flag" : insider.isHoneypot === false ? undefined : "insider-quiet"}>
              <dt>Honeypot</dt>
              <dd>
                {honeypotText(insider.isHoneypot)}
                {insider.isHoneypot === "unknown" && <span className="insider-sub">CoinGecko does not rate this token.</span>}
              </dd>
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

    </section>
  );
}
