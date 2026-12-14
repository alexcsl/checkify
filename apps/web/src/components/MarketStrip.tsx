import type { ReactNode } from "react";
import type { CheckResponse } from "../api.ts";
import { marketFacts, terms, usdCompact } from "../format.ts";
import { Term } from "./Term.tsx";

export function CoinGeckoCredit() {
  return (
    <a className="cg-credit" href="https://www.coingecko.com" target="_blank" rel="noreferrer">
      <img src="/coingecko.svg" width="16" height="16" alt="" />
      Data provided by CoinGecko
    </a>
  );
}

const count = (n: number) => n.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** The CoinGecko numbers behind a check, in one row next to the receipt. */
export function MarketStrip({ result }: { result: CheckResponse }) {
  const f = marketFacts(result.signals, result.insider);
  const facts: { key: string; label: ReactNode; value: string }[] = [];
  if (f.reserveUsd !== null) facts.push({ key: "reserve", label: <Term label="Pool reserves" text={terms.depth} />, value: f.reserveUsd === 0 ? "$0" : usdCompact(f.reserveUsd) });
  if (f.volume24hUsd !== null) facts.push({ key: "volume", label: "24h volume", value: usdCompact(f.volume24hUsd) });
  if (f.top10Pct !== null) facts.push({ key: "top10", label: <Term label="Top 10 hold" text={terms.insiders} />, value: `${f.top10Pct}%` });
  if (f.holders !== null && f.holders >= 10) facts.push({ key: "holders", label: "Holders", value: count(f.holders) });
  if (f.poolAge !== null || f.reserveUsd === 0) facts.push({ key: "age", label: "Pool age", value: f.poolAge ?? "No live pool" });
  if (f.gtScore !== null) facts.push({ key: "gt", label: "GT Score", value: `${Math.round(f.gtScore)}/100` });
  if (facts.length === 0 && !f.rwa) return null;

  return (
    <section className="market" aria-labelledby="market-title">
      <div className="market-head">
        <h2 id="market-title" className="market-title">
          Market
          {f.rwa && <span className="market-kind">Tokenized {f.rwa}</span>}
        </h2>
        <CoinGeckoCredit />
      </div>
      {facts.length > 0 && (
        <dl className="market-facts">
          {facts.map((fact) => (
            <div key={fact.key}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
