/**
 * Statistics for comparing agent configurations.
 *
 * Unit of analysis = TASK, not run. Repeats of the same task under the same config are correlated
 * (same prompt, same difficulty), so treating 3 repeats × 14 tasks as 42 independent samples would
 * overstate confidence. Every interval here is either a Wilson interval on a single proportion
 * (descriptive) or a task-clustered bootstrap; the hypothesis test is a paired sign-flip permutation
 * test over per-task differences (exact when the number of tasks is small).
 */

export interface Interval {
  estimate: number;
  low: number;
  high: number;
}

/** Deterministic PRNG (mulberry32) so the same data always yields the same intervals. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

export function sd(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function percentile(xs: number[], q: number): number {
  return quantile([...xs].sort((a, b) => a - b), q);
}

/** Wilson score interval for a binomial proportion (well-behaved at 0/n and n/n, unlike Wald). */
export function wilson(successes: number, n: number, z = 1.959964): Interval {
  if (n === 0) return { estimate: NaN, low: 0, high: 1 };
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { estimate: p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/**
 * Percentile bootstrap of the mean of per-cluster values (cluster = task).
 * Each element of `clusters` is already the per-task statistic (e.g. a task's mean score).
 */
export function bootstrapMean(clusters: number[], opts: { iterations?: number; seed?: number } = {}): Interval {
  const n = clusters.length;
  const estimate = mean(clusters);
  if (n === 0) return { estimate: NaN, low: NaN, high: NaN };
  if (n === 1) return { estimate, low: estimate, high: estimate };
  const B = opts.iterations ?? 4000;
  const rand = rng(opts.seed ?? 1234);
  const stats = new Array<number>(B);
  for (let b = 0; b < B; b++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += clusters[Math.floor(rand() * n)];
    stats[b] = s / n;
  }
  stats.sort((a, b) => a - b);
  return { estimate, low: quantile(stats, 0.025), high: quantile(stats, 0.975) };
}

/**
 * Two-sided paired sign-flip permutation test for H0: mean difference = 0.
 * Under H0 each task's (candidate − baseline) difference is equally likely to have either sign.
 * Exact enumeration up to 2^16 sign patterns, Monte Carlo beyond (with +1 smoothing).
 */
export function signFlipPValue(diffs: number[], opts: { iterations?: number; seed?: number } = {}): number {
  const d = diffs.filter((x) => x !== 0); // zero differences carry no sign information
  const n = d.length;
  if (n === 0) return 1;
  const observed = Math.abs(d.reduce((a, b) => a + b, 0));
  const eps = 1e-12;
  if (n <= 16) {
    const total = 1 << n;
    let extreme = 0;
    for (let mask = 0; mask < total; mask++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += mask & (1 << i) ? -d[i] : d[i];
      if (Math.abs(s) >= observed - eps) extreme++;
    }
    return extreme / total;
  }
  const B = opts.iterations ?? 20000;
  const rand = rng(opts.seed ?? 4321);
  let extreme = 0;
  for (let b = 0; b < B; b++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += rand() < 0.5 ? -d[i] : d[i];
    if (Math.abs(s) >= observed - eps) extreme++;
  }
  return (extreme + 1) / (B + 1);
}

/** Holm–Bonferroni step-down adjustment (controls family-wise error across candidate arms). */
export function holm(pValues: number[]): number[] {
  const m = pValues.length;
  const order = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const adjusted = new Array<number>(m);
  let running = 0;
  order.forEach(({ p, i }, rank) => {
    running = Math.max(running, Math.min(1, (m - rank) * p));
    adjusted[i] = running;
  });
  return adjusted;
}

/**
 * Approximate minimum detectable effect for a paired design over `nTasks` tasks
 * (two-sided α=0.05, power 0.8): MDE ≈ (z_{.975}+z_{.8}) · σ_d / √n.
 * When no variance has been observed yet we assume σ_d = 0.5 (a conservative value for
 * differences of pass rates in [−1, 1]).
 */
export function minDetectableEffect(diffs: number[]): number {
  const n = diffs.length;
  if (n < 2) return 1;
  const s = sd(diffs) || 0.5;
  return Math.min(1, ((1.959964 + 0.841621) * s) / Math.sqrt(n));
}

export interface RunObservation {
  taskId: string;
  passed: boolean;
  score: number;
}

/** Collapses runs into per-task means (the clusters). */
export function perTask(runs: RunObservation[]): Map<string, { passRate: number; score: number; n: number; passes: number }> {
  const acc = new Map<string, { passes: number; score: number; n: number }>();
  for (const r of runs) {
    const a = acc.get(r.taskId) ?? { passes: 0, score: 0, n: 0 };
    a.n++;
    a.passes += r.passed ? 1 : 0;
    a.score += r.score;
    acc.set(r.taskId, a);
  }
  const out = new Map<string, { passRate: number; score: number; n: number; passes: number }>();
  for (const [k, a] of acc) out.set(k, { passRate: a.passes / a.n, score: a.score / a.n, n: a.n, passes: a.passes });
  return out;
}

export type Verdict = 'better' | 'worse' | 'no_detectable_difference' | 'insufficient_data';

export interface PairedComparison {
  pairedTasks: number;
  passRateDelta: Interval;
  scoreDelta: Interval;
  pValue: number;
  wins: number;
  losses: number;
  ties: number;
  minDetectableEffect: number;
  diffs: number[];
}

export const MIN_PAIRED_TASKS = 5;
export const ALPHA = 0.05;

/** Paired comparison of candidate vs baseline over the tasks both arms have graded runs for. */
export function comparePaired(
  baseline: RunObservation[],
  candidate: RunObservation[],
  opts: { seed?: number } = {},
): PairedComparison {
  const b = perTask(baseline);
  const c = perTask(candidate);
  const taskIds = [...b.keys()].filter((t) => c.has(t)).sort();
  const diffs = taskIds.map((t) => c.get(t)!.passRate - b.get(t)!.passRate);
  const scoreDiffs = taskIds.map((t) => c.get(t)!.score - b.get(t)!.score);
  const seed = opts.seed ?? 99;
  return {
    pairedTasks: taskIds.length,
    passRateDelta: bootstrapMean(diffs, { seed }),
    scoreDelta: bootstrapMean(scoreDiffs, { seed: seed + 1 }),
    pValue: signFlipPValue(diffs, { seed: seed + 2 }),
    wins: diffs.filter((d) => d > 1e-9).length,
    losses: diffs.filter((d) => d < -1e-9).length,
    ties: diffs.filter((d) => Math.abs(d) <= 1e-9).length,
    minDetectableEffect: minDetectableEffect(diffs),
    diffs,
  };
}

/**
 * Verdict requires BOTH a significant (Holm-adjusted) permutation test and a bootstrap CI that
 * excludes zero — the two answer slightly different questions and agreeing protects against
 * edge cases of either with few tasks.
 */
export function verdictFor(c: Pick<PairedComparison, 'pairedTasks' | 'passRateDelta'>, pAdjusted: number): Verdict {
  if (c.pairedTasks < MIN_PAIRED_TASKS) return 'insufficient_data';
  if (pAdjusted < ALPHA && c.passRateDelta.low > 0) return 'better';
  if (pAdjusted < ALPHA && c.passRateDelta.high < 0) return 'worse';
  return 'no_detectable_difference';
}

const pct = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} pp`;
const fmtP = (p: number) => (p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(3)}`);

export function explain(
  verdict: Verdict,
  c: PairedComparison,
  pAdjusted: number,
  names: { baseline: string; candidate: string },
): string {
  const ci = `95% CI ${pct(c.passRateDelta.low)} to ${pct(c.passRateDelta.high)}`;
  const record = `${c.wins} tasks better, ${c.losses} worse, ${c.ties} unchanged`;
  switch (verdict) {
    case 'insufficient_data':
      return `Only ${c.pairedTasks} task(s) have graded runs in both arms; at least ${MIN_PAIRED_TASKS} are needed for a verdict.`;
    case 'better':
    case 'worse':
      return (
        `${names.candidate} ${verdict === 'better' ? 'outperforms' : 'underperforms'} ${names.baseline} by ` +
        `${pct(c.passRateDelta.estimate)} in task pass rate (${ci}; ${fmtP(pAdjusted)}, paired over ${c.pairedTasks} tasks; ${record}). ` +
        `A difference this large is unlikely to be run-to-run noise.`
      );
    default:
      return (
        `No detectable difference: ${pct(c.passRateDelta.estimate)} (${ci}; ${fmtP(pAdjusted)}; ${record}). ` +
        `With ${c.pairedTasks} paired tasks this experiment can reliably detect differences of about ` +
        `${(c.minDetectableEffect * 100).toFixed(0)} pp or more; add tasks or repeats to resolve smaller effects.`
      );
  }
}
