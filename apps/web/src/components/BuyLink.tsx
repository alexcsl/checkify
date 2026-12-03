import { useEffect, useState } from "react";
import type { Verdict } from "@checkify/core";

export function BuyLink({ mint, verdict }: { mint: string; verdict: Verdict }) {
  const [acknowledged, setAcknowledged] = useState(false);
  useEffect(() => setAcknowledged(false), [mint]);

  const href = `https://jup.ag/swap/USDC-${mint}`;
  const gated = verdict === "fails" && !acknowledged;

  return (
    <section className={`buy ${verdict === "fails" ? "buy-fails" : ""}`} aria-label="Buy">
      {gated ? (
        <>
          <p>
            This market failed the check. If you still want to trade it, confirm that you have read the reasons and accept
            the exit cost shown above.
          </p>
          <button type="button" className="secondary" onClick={() => setAcknowledged(true)}>
            I understand, show the buy link
          </button>
        </>
      ) : (
        <>
          <a className="primary buy-link" href={href} target="_blank" rel="noreferrer">
            Buy on Jupiter
            <span className="sr-only"> (opens jup.ag in a new tab)</span>
          </a>
          <p>Opens jup.ag with USDC to this token. Jupiter quotes again before you sign, and that price may differ.</p>
        </>
      )}
    </section>
  );
}
