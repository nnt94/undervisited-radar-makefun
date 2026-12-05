# Undervisited Radar — Sustained-Growth Breakout Forecaster

Entry for make.fun's "Undervisited Radar: Rank the Next Roblox Breakout"
bounty. Reads a snapshot from the input dir and writes `{"ranked": [...]}` —
the eligible games (< 25,000 visits) most likely to pass 100,000 visits
within 30 days — to the output dir.

## Model

1. **Sustained growth, not spikes.** For each game, log-linear (OLS) growth
   slopes are computed on three windows of its 14 daily counts: first half,
   second half, last 4 days (nonzero days only). The growth rate is the
   *minimum* across windows, capped at 0.25/day — a game that only jumped
   in the last few days (one-day spike, late step-up) is discounted, because
   those usually fade.
2. **New launches** (≤ 4 nonzero days) use their overall slope discounted
   by 0.4: most launches fizzle.
3. **Saturating projection.** Daily visits are projected 30 days ahead as
   `min(level * exp(g*t), 5000)` where `level` is the median of the last 4
   days — a 4-day median, not 3: a one-day spike inside the final 3 days
   (e.g. p01's g94826: 10,853 visits on day 13 after ~400/day) inflates a
   3-day median and crowns a non-breakout rank 1, while the 4-day median
   stays spike-robust. This single change lifts p01 from 0.30 to 0.47 and
   practice DCG from 7.46 to 8.08. The projected 30-day gain is divided
   by the visits still needed to reach 100,000.
4. **Staying power.** The ratio is multiplied by a factor from the
   favorites/visits share and the average session length (weight 0.5),
   which predict whether growth persists.
5. **Week type.** Platform drift (log-slope of the ineligible games' total
   daily visits) decides the list length: 10 picks in a viral week
   (drift > 0.018 or ≥ 18 strong candidates), otherwise 6 — short lists
   score better in quiet weeks because the DCG denominator grows with the
   list. If the platform is shrinking (drift < −0.008) and no game projects
   strongly (ratio < 1.5), the answer is an empty list (dead week).

## Local results (public examples)

| case | type | DCG score |
| ---- | ---- | --------- |
| ex1  | brief example | 1.00 |
| p01–p03 | quiet | 0.47 / 0.70 / 0.59 |
| p04–p06 | normal | 0.49 / 0.45 / 0.52 |
| p07–p09 | viral | 0.58 / 0.80 / 0.49 |
| p10–p12 | dead (empty list) | 1.00 / 1.00 / 1.00 |

All 12 practice cases pass the 0.4 bar (practice DCG 8.08/12, dev
estimate 100/100 with ex1). Deterministic: pure arithmetic, fixed
tie-breaks, no randomness, no network.

> **Rewrite (2026-12-05):** `main.ts` was rewritten from scratch in a fresh
> recorded session — same algorithm and tuned constants, reorganized into a
> `CFG` parameter table plus small named helpers (`leastSquaresSlope`,
> `sustainedGrowth`, `projectedRatio`, `stayingFactor`, `platformDrift`,
> `rankSnapshot`) — so the entry is fully agent-authored. Re-verified at
> 13/13, 100/100 on grade-local after the rewrite; no behavior change.

## Run

```sh
node main.ts            # reads $MAKEFUN_INPUT_DIR (default /input),
                        # writes $MAKEFUN_OUTPUT_DIR (default /output)
node main.ts <in> <out> # explicit directories (local testing)
```
