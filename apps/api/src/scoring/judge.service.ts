import { Inject, Injectable } from '@nestjs/common';
import { ENV, Env } from '../config/env';
import { PricingService } from '../pricing/pricing.service';
import { extractJson, JudgeVerdict } from './graders';

export class InfraError extends Error {
  constructor(
    message: string,
    /** false when retrying cannot help (e.g. missing credentials). */
    readonly retryable = true,
  ) {
    super(message);
    this.name = 'InfraError';
  }
}

const SYSTEM = `You are a strict, consistent evaluator of an AI agent's output.
Score ONLY against the rubric. Ignore style unless the rubric mentions it. Do not reward length.
Reply with JSON only: {"reasoning": "<2-4 sentences citing specific evidence>", "score": <number between 0 and 1>}`;

/**
 * LLM-as-judge for qualities that string matching cannot capture. Deterministic settings
 * (temperature 0), a fixed rubric per task and evidence-first reasoning reduce variance;
 * the judge model is recorded on every grader result so judge changes are auditable.
 */
@Injectable()
export class JudgeService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly pricing: PricingService,
  ) {}

  async judge(input: { rubric: string; candidate: string; task: string; model?: string }): Promise<JudgeVerdict> {
    const model = input.model ?? this.env.JUDGE_MODEL;
    if (!this.env.OPENROUTER_API_KEY) throw new InfraError('OPENROUTER_API_KEY is not set; llm_judge cannot run', false);
    const user = `## Task given to the agent\n${input.task}\n\n## Rubric\n${input.rubric}\n\n## Agent output to evaluate\n<<<\n${input.candidate.slice(0, 20_000)}\n>>>`;

    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(`${this.env.OPENROUTER_BASE_URL}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            temperature: 0,
            messages: [
              { role: 'system', content: SYSTEM },
              { role: 'user', content: user },
            ],
          }),
          signal: AbortSignal.timeout(90_000),
        });
        if (res.status === 429 || res.status >= 500) throw new InfraError(`judge HTTP ${res.status}`);
        if (!res.ok) throw new InfraError(`judge HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
        const body = (await res.json()) as {
          choices?: { message?: { content?: string } }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const content = body.choices?.[0]?.message?.content ?? '';
        const parsed = extractJson(content) as { score?: unknown; reasoning?: unknown };
        const score = Number(parsed.score);
        if (!Number.isFinite(score)) throw new InfraError(`judge returned no numeric score: ${content.slice(0, 200)}`);
        const cost = (await this.pricing.cost(model, body.usage?.prompt_tokens ?? 0, body.usage?.completion_tokens ?? 0)) ?? 0;
        return { score: Math.min(1, Math.max(0, score)), reasoning: String(parsed.reasoning ?? ''), model, costUsd: cost };
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      }
    }
    throw lastErr instanceof InfraError ? lastErr : new InfraError(`judge failed: ${(lastErr as Error)?.message}`);
  }
}
