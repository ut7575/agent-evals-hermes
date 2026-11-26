import { describe, expect, it } from 'vitest';
import { ms, pct, pp, pValue, usd } from './format';

describe('format', () => {
  it('formats percentages and handles missing values', () => {
    expect(pct(0.256)).toBe('26%');
    expect(pct(null)).toBe('—');
    expect(pct(NaN)).toBe('—');
  });
  it('signs percentage points', () => {
    expect(pp(0.125)).toBe('+12.5 pp');
    expect(pp(-0.05)).toBe('−5.0 pp');
    expect(pp(0)).toBe('±0.0 pp');
  });
  it('formats small costs with precision', () => {
    expect(usd(0.0042)).toBe('$0.0042');
    expect(usd(1.5)).toBe('$1.50');
  });
  it('formats durations', () => {
    expect(ms(850)).toBe('850 ms');
    expect(ms(12_300)).toBe('12.3 s');
    expect(ms(125_000)).toBe('2m 5s');
  });
  it('formats p-values', () => {
    expect(pValue(0.0001)).toBe('p < 0.001');
    expect(pValue(0.0423)).toBe('p = 0.042');
  });
});
