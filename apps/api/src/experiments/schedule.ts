import { rng } from '../analysis/stats';

export interface PlannedRun {
  armIndex: number;
  taskId: string;
  repeatIndex: number;
  schedOrder: number;
}

function shuffle<T>(xs: T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Interleaved, randomised execution order: repeat-major, tasks shuffled per repeat, arms shuffled
 * per task. Every arm runs each task at roughly the same time, so provider-side drift (latency
 * spikes, rate limits, silent model updates) affects all arms equally instead of biasing whichever
 * arm happened to run last. Seeded → reproducible.
 */
export function planRuns(taskIds: string[], armCount: number, repeats: number, seed: number): PlannedRun[] {
  const rand = rng(seed);
  const out: PlannedRun[] = [];
  let order = 0;
  for (let r = 0; r < repeats; r++) {
    for (const taskId of shuffle(taskIds, rand)) {
      for (const armIndex of shuffle([...Array(armCount).keys()], rand)) {
        out.push({ armIndex, taskId, repeatIndex: r, schedOrder: order++ });
      }
    }
  }
  return out;
}
