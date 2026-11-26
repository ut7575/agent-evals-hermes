import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV, Env } from '../config/env';

export interface ModelPrice {
  /** USD per token. */
  input: number;
  output: number;
  cacheRead: number | null;
  contextLength: number | null;
}

/**
 * Model prices from OpenRouter's public catalogue (no key needed), cached for 6h.
 * Hermes reports tokens but not dollars in stream-json mode, so cost = tokens × list price.
 * Cache-read discounts are ignored (we over- rather than under-estimate).
 */
@Injectable()
export class PricingService {
  private readonly logger = new Logger(PricingService.name);
  private prices = new Map<string, ModelPrice>();
  private fetchedAt = 0;
  private inflight: Promise<void> | null = null;

  constructor(@Inject(ENV) private readonly env: Env) {}

  private async refresh(): Promise<void> {
    if (Date.now() - this.fetchedAt < 6 * 3600_000 && this.prices.size) return;
    this.inflight ??= (async () => {
      try {
        const res = await fetch(`${this.env.OPENROUTER_BASE_URL}/models`, { signal: AbortSignal.timeout(15_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as {
          data: { id: string; context_length?: number; pricing?: Record<string, string> }[];
        };
        const next = new Map<string, ModelPrice>();
        for (const m of body.data) {
          if (!m.pricing) continue;
          next.set(m.id, {
            input: Number(m.pricing.prompt ?? 0),
            output: Number(m.pricing.completion ?? 0),
            cacheRead: m.pricing.input_cache_read ? Number(m.pricing.input_cache_read) : null,
            contextLength: m.context_length ?? null,
          });
        }
        this.prices = next;
        this.fetchedAt = Date.now();
        this.logger.log(`loaded prices for ${next.size} models`);
      } catch (err) {
        this.logger.warn(`could not load model prices: ${(err as Error).message}; costs will be reported as unknown`);
      } finally {
        this.inflight = null;
      }
    })();
    await this.inflight;
  }

  async price(model: string): Promise<ModelPrice | null> {
    await this.refresh();
    return this.prices.get(model) ?? null;
  }

  async cost(model: string, inputTokens: number, outputTokens: number): Promise<number | null> {
    const p = await this.price(model);
    if (!p) return null;
    return inputTokens * p.input + outputTokens * p.output;
  }

  async listModels(): Promise<{ id: string; inputPerM: number; outputPerM: number; contextLength: number | null }[]> {
    await this.refresh();
    return [...this.prices.entries()]
      .map(([id, p]) => ({ id, inputPerM: p.input * 1e6, outputPerM: p.output * 1e6, contextLength: p.contextLength }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
}
