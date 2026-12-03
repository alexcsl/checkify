# Checkify forward-test report

Generated: 2026-12-03T05:17:01.503Z. Cohorts: 1.
Split: sha256(mint) last hex digit: even is train, odd is held-out.
Labels come from a forward test: tokens are scored at cohort time and labelled 24 hours later.
bad = max drawdown over 24h above 50%, or Jupiter 500 USD round-trip loss above 15%, or top-pool liquidity down more than 70%.

## Held-out

Entries: 44. Labelled bad or ok: 0. Pending or unknown: 44.

| Verdict | Entries | Share | Label bad | Label ok | Label unknown |
|---|---|---|---|---|---|
| holds | 0 | 0.0% | 0 | 0 | 0 |
| caution | 16 | 36.4% | 0 | 0 | 0 |
| fails | 19 | 43.2% | 0 | 0 | 0 |
| insufficient | 9 | 20.5% | 0 | 0 | 0 |

False holds (verdict holds, label bad): 0 of 0 holds with a known label.
Rate: n/a. 95% one-sided Clopper-Pearson upper bound: n/a.

## Train

Entries: 36. Labelled bad or ok: 0. Pending or unknown: 36.

| Verdict | Entries | Share | Label bad | Label ok | Label unknown |
|---|---|---|---|---|---|
| holds | 0 | 0.0% | 0 | 0 | 0 |
| caution | 8 | 22.2% | 0 | 0 | 0 |
| fails | 20 | 55.6% | 0 | 0 | 0 |
| insufficient | 8 | 22.2% | 0 | 0 | 0 |

False holds (verdict holds, label bad): 0 of 0 holds with a known label.
Rate: n/a. 95% one-sided Clopper-Pearson upper bound: n/a.

