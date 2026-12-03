export const EXCLUDED_MINTS = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);
const STABLE_SYMBOL = /usd|eur|dai|^usd/i;

export interface Candidate {
  mint: string;
  pool: string;
  symbol: string;
  reserveUsd: number;
  ageHours: number;
  volume24h: number;
  source: string;
}

export function parseCandidates(json: any, source: string, now: number): Candidate[] {
  const out: Candidate[] = [];
  for (const p of Array.isArray(json?.data) ? json.data : []) {
    const a = p?.attributes;
    const baseId = String(p?.relationships?.base_token?.data?.id ?? "").replace(/^solana_/, "");
    const quoteId = String(p?.relationships?.quote_token?.data?.id ?? "").replace(/^solana_/, "");
    const [baseSym = "", quoteSym = ""] = String(a?.name ?? "").split(" / ");
    const useQuote = EXCLUDED_MINTS.has(baseId);
    const mint = useQuote ? quoteId : baseId;
    const symbol = (useQuote ? quoteSym : baseSym).replace(/\s+\d+(\.\d+)?%$/, "");
    const price = Number(useQuote ? a?.quote_token_price_usd : a?.base_token_price_usd);
    const reserve = Number(a?.reserve_in_usd);
    const created = Date.parse(a?.pool_created_at ?? "");
    if (!mint || EXCLUDED_MINTS.has(mint) || !Number.isFinite(reserve) || !Number.isFinite(created) || !a?.address) continue;
    if (STABLE_SYMBOL.test(symbol) || (price > 0.95 && price < 1.05 && /usd|eur/i.test(String(a?.name)))) continue;
    out.push({
      mint,
      pool: a.address,
      symbol,
      reserveUsd: reserve,
      ageHours: (now - created) / 3_600_000,
      volume24h: Number(a?.volume_usd?.h24) || 0,
      source,
    });
  }
  return out;
}
