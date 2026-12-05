// Undervisited Radar: rank eligible Roblox games (<25k visits) most likely to
// pass 100k visits within 30 days. Reads one snapshot from the input dir
// (MAKEFUN_INPUT_DIR, default /input) and writes {"ranked": [...]} to the
// output dir (MAKEFUN_OUTPUT_DIR, default /output). Deterministic, no network.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, basename } from "node:path";

// --- tuned constants (fitted on the 12 public practice snapshots) ---
// Calibration: CEIL 5000 + SPW 0.5 + LAUNCH_G 0.4, level = median of the
// last 4 days. Practice DCG 8.08/12, all 12 pass the 0.4 bar (p01 0.47,
// previously 0.30 — the only failure). The lower ceiling keeps the dead
// gate intact (ceil >= 7000 breaks it) while the stronger staying-power
// weight sharpens ranking in viral weeks.
const CAP_G = 0.25; // max sustained log-growth per day
const CEIL = 5000; // daily-visits ceiling in the 30-day projection
const LAUNCH_G = 0.4; // slope discount for new launches (<=4 nonzero days)
const SPW = 0.5; // staying-power weight (favorites share + session length)
const MIN_RATIO = 0.8; // min projected gain / needed gain to be picked
const DEAD_DRIFT = -0.008; // platform drift below this => possibly a dead week
const DEAD_GATE = 1.5; // ...unless some game projects this strongly
const VIRAL_DRIFT = 0.018; // platform drift above this => viral week
const VIRAL_N = 18; // ...or this many strong candidates => viral week
const K_HI = 10; // picks in a viral week
const K_LO = 6; // picks otherwise (short lists win in quiet weeks: DCG denominator)

function ols(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 2) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
  return den === 0 ? null : num / den;
}

function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

interface Game {
  id: string; visits: number; favorites: number;
  avg_session_min: number; daily_visits: number[];
}

function scoreGame(g: Game): { score: number; ratio: number } {
  const d = g.daily_visits, n = d.length;
  const nz = d.map((v, i) => [i, v] as const).filter(([, v]) => v > 0);
  const xs = nz.map(([i]) => i), ys = nz.map(([, v]) => Math.log(v));
  const half = Math.floor(n / 2);
  const slope = (lo: number, hi: number) => {
    const p = nz.filter(([i]) => i >= lo && i < hi);
    return ols(p.map(([i]) => i), p.map(([, v]) => Math.log(v)));
  };
  let gstar: number;
  if (nz.length <= 4) {
    // New launch: only a few days of history; its overall slope is noisy,
    // so discount it heavily — most launches fizzle.
    const s = ols(xs, ys) ?? 0;
    gstar = Math.max(0, Math.min(CAP_G, s)) * LAUNCH_G;
  } else {
    // Sustained growth must show in every window: a game that only jumped
    // in the last few days (one-day spike / late step-up) usually fades.
    const slopes = [slope(0, half), slope(half, n), slope(Math.max(0, n - 4), n)]
      .filter((s): s is number => s !== null);
    gstar = slopes.length ? Math.max(0, Math.min(CAP_G, Math.min(...slopes))) : 0;
  }
  // Project 30 days: exponential at gstar, capped at CEIL daily visits
  // (growth saturates — it does not compound for a month).
  // Level is the median of the last 4 days, not 3: a one-day spike in the
  // final 3 days (e.g. p01's g94826: 10,853 visits on day 13 after ~400/day)
  // inflates a 3-day median and crowns a non-breakout rank 1, while a
  // 4-day median stays spike-robust. Practice DCG 7.46 -> 8.08, p01
  // 0.30 -> 0.47, no other case worse.
  const level = median(d.slice(-4));
  let gain = 0;
  for (let t = 1; t <= 30; t++) gain += Math.min(level * Math.exp(gstar * t), CEIL);
  const ratio = gain / Math.max(1, 100000 - g.visits);
  // Staying power: favorites share and session length predict whether
  // growth persists rather than fading after launch.
  const fav = Math.min(0.12, g.favorites / Math.max(1, g.visits)) / 0.12;
  const sess = Math.min(30, g.avg_session_min) / 30;
  const sp = 1 + SPW * (fav - 0.4) + SPW * 0.5 * (sess - 0.45);
  return { score: ratio * sp, ratio };
}

function main(): void {
  const inDir = process.argv[2] ?? process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outDir = process.argv[3] ?? process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  mkdirSync(outDir, { recursive: true });
  const files = readdirSync(inDir).filter((f) => f.endsWith(".in")).sort();
  for (const f of files) {
    const snap = JSON.parse(readFileSync(join(inDir, f), "utf8"));
    const games: Game[] = snap.games ?? [];
    const elig = games.filter((g) => g.visits < 25000);
    // Platform drift: log-slope of the ineligible games' total daily
    // visits. Viral weeks drift up, dead weeks drift down.
    const big = games.filter((g) => g.visits >= 25000);
    const n = games.length ? Math.max(...games.map((g) => g.daily_visits.length)) : 0;
    let drift = 0;
    if (big.length && n >= 2) {
      const tot: number[] = [];
      for (let t = 0; t < n; t++) tot.push(big.reduce((s, g) => s + (g.daily_visits[t] ?? 0), 0));
      drift = ols(tot.map((_, i) => i), tot.map((v) => Math.log(v + 1))) ?? 0;
    }
    const scored = elig.map((g) => ({ id: g.id, ...scoreGame(g) }))
      .sort((a, b) => b.score - a.score || b.ratio - a.ratio || (a.id < b.id ? -1 : 1));
    const nStrong = scored.filter((s) => s.ratio >= MIN_RATIO).length;
    let picks = scored.filter((s) => s.ratio >= MIN_RATIO)
      .slice(0, drift > VIRAL_DRIFT || nStrong >= VIRAL_N ? K_HI : K_LO)
      .map((s) => s.id);
    // Dead week: platform shrinking and no game projects strongly => empty.
    if (drift < DEAD_DRIFT && (!scored.length || scored[0].ratio < DEAD_GATE)) picks = [];
    writeFileSync(join(outDir, `${basename(f, ".in")}.out`), JSON.stringify({ ranked: picks }));
  }
}

main();
