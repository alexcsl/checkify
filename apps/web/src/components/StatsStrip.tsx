import { useEffect, useState } from "react";
import { getStats, type PublicStats } from "../api.ts";

const fields: { key: keyof Omit<PublicStats, "asOf">; label: string }[] = [
  { key: "totalChecks", label: "Checks run" },
  { key: "distinctTokens", label: "Tokens checked" },
  { key: "cohortTokens", label: "Tokens benchmarked" },
  { key: "labels", label: "Outcome labels" },
  { key: "portfolioChecks", label: "Wallets checked" },
  { key: "swapsBuilt", label: "Swaps built" },
];

export function StatsStrip() {
  const [stats, setStats] = useState<PublicStats | null>(null);

  useEffect(() => {
    let live = true;
    getStats().then((s) => live && setStats(s));
    return () => {
      live = false;
    };
  }, []);

  if (!stats) return null;
  const shown = fields.filter((f) => stats[f.key] > 0);
  if (shown.length === 0) return null;
  return (
    <dl className="stats-strip" aria-label="Checkify so far">
      {shown.map((f) => (
        <div key={f.key}>
          <dt>{f.label}</dt>
          <dd>{stats[f.key].toLocaleString("en-US")}</dd>
        </div>
      ))}
    </dl>
  );
}
