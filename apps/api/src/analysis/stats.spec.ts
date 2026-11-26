import { describe, expect, it } from 'vitest';
import {
  bootstrapMean,
  comparePaired,
  holm,
  minDetectableEffect,
  RunObservation,
  signFlipPValue,
  verdictFor,
  wilson,
} from './stats';

describe('wilson', () => {
  it('matches the textbook value for 8/10', () => {
    const w = wilson(8, 10);
    expect(w.estimate).toBeCloseTo(0.8);
    expect(w.low).toBeCloseTo(0.4902, 3);
    expect(w.high).toBeCloseTo(0.9433, 3);
  });
  it('stays inside [0,1] at the extremes', () => {
    expect(wilson(0, 5).low).toBe(0);
    expect(wilson(5, 5).high).toBe(1);
    expect(wilson(0, 5).high).toBeGreaterThan(0.4);
  });
});

describe('bootstrapMean', () => {
  it('is deterministic for a fixed seed and brackets the mean', () => {
    const xs = [0.1, 0.5, 0.9, 0.3, 0.7, 0.2, 0.8];
    const a = bootstrapMean(xs, { seed: 7 });
    const b = bootstrapMean(xs, { seed: 7 });
    expect(a).toEqual(b);
    expect(a.low).toBeLessThan(a.estimate);
    expect(a.high).toBeGreaterThan(a.estimate);
  });
  it('collapses to a point when there is no variance', () => {
    const r = bootstrapMean([1, 1, 1, 1]);
    expect(r.low).toBe(1);
    expect(r.high).toBe(1);
  });
});

describe('signFlipPValue', () => {
  it('gives the exact two-sided p for all-positive differences', () => {
    // 6 non-zero positive diffs: only the all-+ and all-− patterns are as extreme → 2/64
    expect(signFlipPValue([1, 1, 1, 1, 1, 1])).toBeCloseTo(2 / 64, 10);
  });
  it('ignores zero differences', () => {
    expect(signFlipPValue([0, 0, 0, 1, 1, 1, 1, 1, 1])).toBeCloseTo(2 / 64, 10);
  });
  it('is 1 when nothing differs', () => {
    expect(signFlipPValue([0, 0, 0])).toBe(1);
  });
  it('is large for balanced noise', () => {
    expect(signFlipPValue([0.3, -0.3, 0.6, -0.6, 0.3, -0.3])).toBeGreaterThan(0.5);
  });
  it('uses Monte Carlo above 16 tasks and stays sensible', () => {
    const p = signFlipPValue(new Array(30).fill(1));
    expect(p).toBeLessThan(0.001);
  });
});

describe('holm', () => {
  it('adjusts step-down and keeps monotonicity', () => {
    expect(holm([0.01, 0.04, 0.03])).toEqual([0.03, 0.06, 0.06]);
  });
  it('is identity for a single test', () => {
    expect(holm([0.02])).toEqual([0.02]);
  });
});

function runs(spec: Record<string, boolean[]>): RunObservation[] {
  return Object.entries(spec).flatMap(([taskId, outcomes]) =>
    outcomes.map((passed) => ({ taskId, passed, score: passed ? 1 : 0 })),
  );
}

describe('comparePaired', () => {
  const tasks = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

  it('detects a clear improvement', () => {
    const base = runs(Object.fromEntries(tasks.map((t) => [t, [false, false, false]])));
    const cand = runs(Object.fromEntries(tasks.map((t) => [t, [true, true, true]])));
    const c = comparePaired(base, cand);
    expect(c.pairedTasks).toBe(8);
    expect(c.passRateDelta.estimate).toBe(1);
    expect(c.wins).toBe(8);
    expect(c.pValue).toBeCloseTo(2 / 256, 10);
    expect(verdictFor(c, c.pValue)).toBe('better');
  });

  it('does not call a winner on identical arms', () => {
    const outcomes = Object.fromEntries(tasks.map((t, i) => [t, [i % 2 === 0, true, false]]));
    const c = comparePaired(runs(outcomes), runs(outcomes));
    expect(c.passRateDelta.estimate).toBe(0);
    expect(c.ties).toBe(8);
    expect(verdictFor(c, c.pValue)).toBe('no_detectable_difference');
  });

  it('only pairs tasks present in both arms', () => {
    const c = comparePaired(runs({ a: [true], b: [true] }), runs({ b: [false], z: [true] }));
    expect(c.pairedTasks).toBe(1);
    expect(verdictFor(c, c.pValue)).toBe('insufficient_data');
  });

  it('treats repeats as a cluster, not independent samples', () => {
    // One task flips, the rest tie: 30 repeats on one task must not create significance.
    const base = runs({ a: new Array(30).fill(false), b: [true], c: [true], d: [true], e: [true], f: [true] });
    const cand = runs({ a: new Array(30).fill(true), b: [true], c: [true], d: [true], e: [true], f: [true] });
    const c = comparePaired(base, cand);
    expect(c.pValue).toBe(1); // a single non-zero difference: both signs equally extreme
    expect(verdictFor(c, c.pValue)).toBe('no_detectable_difference');
  });
});

describe('minDetectableEffect', () => {
  it('shrinks with more tasks', () => {
    const small = minDetectableEffect([0.5, -0.5, 0.5, -0.5]);
    const big = minDetectableEffect(new Array(40).fill(0).map((_, i) => (i % 2 ? 0.5 : -0.5)));
    expect(big).toBeLessThan(small);
  });
});
