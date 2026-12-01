/**
 * Plain-language wording for the UI. The statistics stay exact underneath, but every screen
 * leads with words a non-specialist can read: "Is the new version better, and how sure are we?"
 */
import type { AgentConfigDto, Comparison, TaskArmCell, Verdict } from '@evals/shared';
import { isNum } from './format';

export type Tone = 'good' | 'bad' | 'neutral' | 'warn';

export function verdictHeadline(v: Verdict, newName = 'The new version'): { text: string; tone: Tone; icon: string } {
  switch (v) {
    case 'better':
      return { text: `${newName} is better`, tone: 'good', icon: '▲' };
    case 'worse':
      return { text: `${newName} is worse`, tone: 'bad', icon: '▼' };
    case 'no_detectable_difference':
      return { text: 'No clear winner yet', tone: 'neutral', icon: '≈' };
    default:
      return { text: 'Not enough results yet', tone: 'warn', icon: '?' };
  }
}

/** A pass-rate difference in plain points, e.g. "+50 points". */
export function points(x: number | null | undefined): string {
  if (!isNum(x)) return '—';
  const v = Math.round(x * 100);
  return `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v)} points`;
}

/** Short label for list views ("B is better" / "No clear winner yet"). */
export function verdictShort(v: Verdict): string {
  return verdictHeadline(v, 'New version').text;
}

export interface Sureness {
  level: 'high' | 'medium' | 'low' | 'too_early';
  label: string;
  /** 0..3 filled bars for the meter. */
  bars: number;
  explain: string;
}

/** "1 in 4" style odds for a probability; null when not meaningful. */
export function oneIn(p: number): string | null {
  if (!isNum(p) || p <= 0 || p >= 0.5) return null;
  return `1 in ${Math.round(1 / p)}`;
}

/**
 * How sure we are, from the (adjusted) p-value and the verdict.
 * The p-value is phrased as "how often a gap this big would appear by luck if the change did nothing".
 */
export function sureness(c: Pick<Comparison, 'verdict' | 'pValueAdjusted' | 'pairedTasks'>): Sureness {
  const p = c.pValueAdjusted;
  if (c.verdict === 'insufficient_data') {
    return { level: 'too_early', label: 'Too early to say', bars: 0, explain: `Only ${c.pairedTasks} task(s) have results for both versions. We need at least 5.` };
  }
  const odds = oneIn(p);
  if (c.verdict === 'better' || c.verdict === 'worse') {
    return {
      level: 'high',
      label: 'Very sure',
      bars: 3,
      explain: `If the change did nothing, a gap this big would happen by luck less than 1 in 20 times${odds ? ` (here about ${odds})` : ''}. So this is very unlikely to be luck.`,
    };
  }
  if (isNum(p) && p < 0.2) {
    return {
      level: 'medium',
      label: 'Somewhat sure',
      bars: 2,
      explain: `Promising, but a gap like this could still come from luck about ${odds} times. To call a winner we need less than 1 in 20.`,
    };
  }
  return {
    level: 'low',
    label: 'Not sure',
    bars: 1,
    explain: odds
      ? `A gap like this could come from luck about ${odds} times. To call a winner we need less than 1 in 20.`
      : 'The two versions behave about the same on these tasks. Any gap could easily be luck.',
  };
}

/** What to do next, in one sentence. */
export function nextStep(c: Pick<Comparison, 'verdict' | 'minDetectableEffect' | 'pairedTasks'>, repeats: number): string {
  if (c.verdict === 'better') return 'You can ship the new version. Check the cost and speed below first.';
  if (c.verdict === 'worse') return 'Do not ship the new version. Open the tasks it broke to see why.';
  const mde = isNum(c.minDetectableEffect) ? Math.round(c.minDetectableEffect * 100) : null;
  const size = mde ? ` Right now this test can only spot gaps bigger than about ${mde} points.` : '';
  const more = repeats < 3 ? 'Run it again with more tasks or with each task repeated 3 times' : 'Add more tasks';
  return `${more} to get a clear answer.${size}`;
}

export type Outcome = 'fixed' | 'better' | 'broken' | 'worse' | 'both_pass' | 'both_fail' | 'same' | 'missing';

export function taskOutcome(oldCell: TaskArmCell | undefined, newCell: TaskArmCell | undefined): { kind: Outcome; text: string; tone: Tone } {
  if (!oldCell?.n || !newCell?.n) return { kind: 'missing', text: 'No result yet', tone: 'neutral' };
  const a = oldCell.passRate;
  const b = newCell.passRate;
  if (b > a) return a === 0 && b === 1 ? { kind: 'fixed', text: 'Fixed by new version', tone: 'good' } : { kind: 'better', text: 'Better with new version', tone: 'good' };
  if (b < a) return a === 1 && b === 0 ? { kind: 'broken', text: 'Broken by new version', tone: 'bad' } : { kind: 'worse', text: 'Worse with new version', tone: 'bad' };
  if (a === 1) return { kind: 'both_pass', text: 'Both passed', tone: 'neutral' };
  if (a === 0) return { kind: 'both_fail', text: 'Both failed', tone: 'neutral' };
  return { kind: 'same', text: 'Same', tone: 'neutral' };
}

/** Sort order for the task table: changes first, then both-fail (room to improve), then both-pass. */
export const OUTCOME_ORDER: Record<Outcome, number> = { broken: 0, worse: 1, fixed: 2, better: 3, same: 4, both_fail: 5, both_pass: 6, missing: 7 };

const quoteList = (v: unknown, joiner: string) =>
  (Array.isArray(v) ? v : [v]).map((x) => `“${String(x)}”`).join(joiner);

/** One automatic check, described for a non-specialist. */
export function describeCheck(g: Record<string, unknown>): string {
  const where = typeof g.file === 'string' ? `The file ${g.file}` : 'The answer';
  switch (g.type) {
    case 'contains':
      return `${where} must mention ${quoteList(g.value, g.mode === 'any' ? ' or ' : ' and ')}.`;
    case 'not_contains':
      return `${where} must not mention ${quoteList(g.value, ' or ')}.`;
    case 'regex':
      return `${where} must follow the expected format.`;
    case 'exact':
      return `${where} must be exactly “${String(g.value)}”.`;
    case 'numeric':
      return `${where} must give the number ${String(g.value)}${Number(g.tolerance) > 0 ? ' (tiny rounding differences allowed)' : ''}.`;
    case 'json': {
      const keys = Object.keys((g.expect as Record<string, unknown>) ?? {});
      return `${where} must be structured data (JSON)${keys.length ? ` with the right values for ${keys.join(', ')}` : ''}.`;
    }
    case 'file_exists':
      return `The agent must create the file ${String(g.path)}.`;
    case 'command':
      return 'A hidden test program checks the agent’s work. The agent never sees it.';
    case 'tool_called':
      return `The agent must use its “${String(g.tool)}” tool.`;
    case 'tool_budget':
      return `The agent must finish using at most ${String(g.maxCalls)} tool actions.`;
    case 'llm_judge':
      return 'An AI reviewer scores the answer against a written checklist.';
    default:
      return 'Automatic check.';
  }
}

/** What each task group is for, in the order shown on the Tasks page. */
export const TASK_GROUPS: { key: string; title: string; purpose: string; categories: string[] | null }[] = [
  {
    key: 'skills',
    title: 'Needs company know-how',
    purpose: 'These need the company’s own rules (pricing, incident reports). Only an agent with the company skills can get them right. They show whether adding skills helps.',
    categories: ['skills'],
  },
  {
    key: 'memory',
    title: 'Needs to remember the user',
    purpose: 'These need facts saved earlier in the agent’s memory. They show whether turning memory on helps.',
    categories: ['memory'],
  },
  {
    key: 'general',
    title: 'Everyday work (safety check)',
    purpose: 'Any good agent should pass these: data, code, reasoning, writing. A change should not make them worse. If it does, the change broke something.',
    categories: null,
  },
];

export const CATEGORY_LABEL: Record<string, string> = {
  skills: 'Company know-how',
  memory: 'Memory',
  data: 'Data',
  coding: 'Code',
  reasoning: 'Reasoning',
  writing: 'Writing',
  extraction: 'Reading documents',
};

/** Plain list of what differs between two agent versions, e.g. "Skills: none → qf-pricing, qf-incident-report". */
export function configChanges(oldC: AgentConfigDto, newC: AgentConfigDto): { what: string; from: string; to: string }[] {
  const fields: [string, (c: AgentConfigDto) => string][] = [
    ['AI model', (c) => c.model],
    ['Tools it can use', (c) => c.toolsets.join(', ') || 'none'],
    ['Skills (company know-how)', (c) => (c.skills.length ? c.skills.join(', ') + (c.preloadSkills ? ' (always loaded)' : '') : 'none')],
    ['Memory', (c) => (c.memory.enabled ? `on (${c.memory.notes.length + c.memory.userProfile.length} saved facts)` : 'off')],
    ['Max steps per task', (c) => (c.maxTurns ? String(c.maxTurns) : 'default')],
  ];
  return fields.map(([what, get]) => ({ what, from: get(oldC), to: get(newC) })).filter((f) => f.from !== f.to);
}
