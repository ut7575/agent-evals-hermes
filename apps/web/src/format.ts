export const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

export function pct(x: number | null | undefined, digits = 0): string {
  return isNum(x) ? `${(x * 100).toFixed(digits)}%` : '—';
}

/** Signed percentage points, e.g. +12.5 pp */
export function pp(x: number | null | undefined, digits = 1): string {
  if (!isNum(x)) return '—';
  const v = x * 100;
  return `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(digits)} pp`;
}

export function usd(x: number | null | undefined): string {
  if (!isNum(x)) return '—';
  if (x === 0) return '$0';
  if (Math.abs(x) < 0.01) return `$${x.toFixed(4)}`;
  return `$${x.toFixed(2)}`;
}

export function ms(x: number | null | undefined): string {
  if (!isNum(x)) return '—';
  if (x < 1000) return `${Math.round(x)} ms`;
  if (x < 60_000) return `${(x / 1000).toFixed(1)} s`;
  return `${Math.floor(x / 60_000)}m ${Math.round((x % 60_000) / 1000)}s`;
}

export function int(x: number | null | undefined): string {
  return isNum(x) ? Math.round(x).toLocaleString('en-US') : '—';
}

export function pValue(p: number | null | undefined): string {
  if (!isNum(p)) return '—';
  return p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(3)}`;
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return '—';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Categorical slots in fixed order (validated palette); arm colour follows arm order, never rank. */
export const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)'];
export const seriesColor = (i: number) => SERIES[i % SERIES.length];

export const VERDICT_LABEL: Record<string, string> = {
  better: 'Better',
  worse: 'Worse',
  no_detectable_difference: 'No detectable difference',
  insufficient_data: 'Not enough data',
};
