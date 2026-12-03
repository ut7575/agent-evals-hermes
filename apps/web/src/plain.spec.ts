import { describe, expect, it } from 'vitest';
import type { TaskArmCell } from '@evals/shared';
import { describeCheck, nextStep, oneIn, sureness, taskOutcome, verdictHeadline } from './plain';

const cell = (passRate: number, n = 1): TaskArmCell => ({ armId: 'a', n, passes: Math.round(passRate * n), passRate, meanScore: passRate, runIds: ['r'] });

describe('plain wording', () => {
  it('turns verdicts into a headline', () => {
    expect(verdictHeadline('better', 'Skills').text).toBe('Skills is better');
    expect(verdictHeadline('no_detectable_difference').text).toBe('No clear winner yet');
    expect(verdictHeadline('insufficient_data').tone).toBe('warn');
    const early = verdictHeadline('insufficient_data', 'The new version', 1);
    expect(early).toMatchObject({ text: 'The new version did better in this small test', tone: 'good', early: true });
    expect(verdictHeadline('insufficient_data', 'X', -1).text).toBe('X did worse in this small test');
    expect(verdictHeadline('insufficient_data', 'X', 0).text).toBe('No difference in this small test');
  });
  it('phrases p-values as odds of luck', () => {
    expect(oneIn(0.25)).toBe('1 in 4');
    expect(oneIn(0.01)).toBe('1 in 100');
    expect(oneIn(0.8)).toBeNull();
  });
  it('grades how sure we are', () => {
    expect(sureness({ verdict: 'better', pValueAdjusted: 0.01, pairedTasks: 14 }).level).toBe('high');
    expect(sureness({ verdict: 'no_detectable_difference', pValueAdjusted: 0.1, pairedTasks: 14 }).level).toBe('medium');
    const low = sureness({ verdict: 'no_detectable_difference', pValueAdjusted: 0.25, pairedTasks: 6 });
    expect(low.level).toBe('low');
    expect(low.explain).toContain('1 in 4');
    expect(sureness({ verdict: 'insufficient_data', pValueAdjusted: 1, pairedTasks: 3 }).level).toBe('too_early');
  });
  it('labels each task outcome', () => {
    expect(taskOutcome(cell(0), cell(1)).kind).toBe('fixed');
    expect(taskOutcome(cell(1), cell(0)).kind).toBe('broken');
    expect(taskOutcome(cell(1 / 3, 3), cell(2 / 3, 3)).kind).toBe('better');
    expect(taskOutcome(cell(1), cell(1)).kind).toBe('both_pass');
    expect(taskOutcome(cell(0), cell(0)).kind).toBe('both_fail');
    expect(taskOutcome(undefined, cell(1)).kind).toBe('missing');
  });
  it('suggests a next step', () => {
    expect(nextStep({ verdict: 'no_detectable_difference', minDetectableEffect: 0.63, pairedTasks: 6 }, 1)).toContain('63 points');
    expect(nextStep({ verdict: 'better', minDetectableEffect: 0.2, pairedTasks: 14 }, 3)).toContain('ship');
  });
  it('describes checks in plain words', () => {
    expect(describeCheck({ type: 'numeric', value: 58.6, tolerance: 0.005 })).toBe('The answer must give the number 58.6 (tiny rounding differences allowed).');
    expect(describeCheck({ type: 'contains', value: ['P1', 'Central'], mode: 'any' })).toBe('The answer must mention “P1” or “Central”.');
    expect(describeCheck({ type: 'file_exists', path: 'report.md' })).toBe('The agent must create the file report.md.');
    expect(describeCheck({ type: 'command', run: 'x' })).toContain('hidden test');
  });
});
