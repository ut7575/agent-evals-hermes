# Approximate costs

There are two cost centres: **model inference**, which dominates and scales with runs, and
**infrastructure**, which is small and roughly fixed.

## 1. Inference (per experiment)

```
cost ≈ runs × (input_tokens_per_run × price_in + output_tokens_per_run × price_out)  +  judge calls
runs = tasks × configs × repeats
```

An agent run is multi-turn. Every model call resends the system prompt, the tool schemas and the growing
conversation, so input tokens dominate: typically 10 to 30 times the output tokens. A single-turn
question costs about 1 model call; a debugging task costs 5 to 15.

**Measured in the real experiment.** Six real Hermes runs on `nvidia/nemotron-3-ultra-550b-a55b:free`
(see [EXPERIMENT.md](EXPERIMENT.md)). The free model costs $0; the last column prices the same tokens at
Haiku 5.5 list price ($0.10 / $0.50 per M) for scale.

| Run (task · version) | Model calls | Input tokens | Output tokens | Time | ≈ cost at Haiku price |
|---|---|---|---|---|---|
| Pricing quote · baseline | 5 | 8,669 | 296 | 41 s | $0.0010 |
| Pricing quote · + skills | 4 | 18,567 | 1,629 | 70 s | $0.0027 |
| Recall identifier · baseline | 6 | 13,303 | 554 | 37 s | $0.0016 |
| Recall identifier · + memory | 1 | 5,467 | 76 | 20 s | $0.0006 |
| Fix unit tests · baseline | 7 | 28,852 | 1,924 | 1 m 54 s | $0.0038 |
| Fix unit tests · no terminal | 8 | 23,158 | 2,286 | 2 m 4 s | $0.0035 |
| **Mean per run** | **5.2** | **16,336** | **1,128** | **68 s** | **$0.0022** |

What the measurements show:
- **Input dominates:** about 14× the output tokens on average.
- **Debugging costs most:** about 3× a single-answer task. Recalling a fact from memory is the cheapest
  run of all, because the answer is already in context.
- **Skills cost tokens:** reading the skill and computing the answer cost about 2.3× the tokens of the
  baseline's quick give-up. That is the price of getting it right.
- **The default estimate is conservative.** These runs averaged about 16k input tokens, under the 40k the
  estimator assumes until it has measurements, so pre-run estimates err on the high side.

The platform measures these per model and uses them for future pre-run estimates. Until at least 5 runs
of a model exist, it assumes 40k input / 1.5k output tokens per run.

### Rules of thumb (14 tasks × 2 configs × 3 repeats = 84 runs)

| Model class | Example ($/M in · out) | ≈ cost / run* | ≈ 84-run experiment |
|---|---|---|---|
| nano / flash | gpt-5-nano ($0.05 · $0.40) | $0.002 | ~$0.20 |
| small | claude-haiku-5.5 ($0.10 · $0.50) | $0.005 | ~$0.40 |
| mid | gpt-5-mini ($0.25 · $2.00) | $0.013 | ~$1.10 |
| frontier | claude-sonnet-5.5 ($2 · $10) | $0.10 | ~$8.50 |

\*At 40k input and 1.5k output tokens per run. Real numbers vary 3–5× by task type: single-answer tasks
are much cheaper, coding tasks much more expensive.

**LLM judge.** About 2.5k input and 300 output tokens per call. With gpt-5-mini that is about $0.0012 per
judged run. One task in the sample suite uses a judge, so judging adds less than 1% to cost.

**Retries.** Only infra failures are retried, up to 3 attempts. Failed provider calls usually bill few
or no tokens.

### Controls built in
- A pre-run estimate is shown in the UI, and the experiment is **refused above `EXPERIMENT_BUDGET_USD`**
  (default $10).
- Per-run limits: `maxTurns` (default 25) caps model calls; the timeout (default 300 s) caps wall-clock
  time.
- Spend is tracked live per run, per arm and per experiment, and exported as the
  `evals_cost_usd_total` Prometheus counter.

## 2. Infrastructure

| Deployment | What | ≈ monthly |
|---|---|---|
| Local (this repo) | Docker Compose on a laptop | $0 |
| Small team | 1 VM, 4 vCPU / 8 GB (app + 4–8 concurrent agents) + managed Postgres (small) | $60–100 |
| Scaled | API instance + N worker containers (`RUNNER_ENABLED`), each ~1 vCPU / 1 GB per concurrent agent | ~$15–25 per extra 4 concurrent agents |

- **Agent processes** are mostly waiting on the network: roughly 150–300 MB RSS and low CPU each, except
  during tool execution such as tests.
- **Storage:** about 20–200 KB per run (trace, transcript and workspace snapshot), so 10,000 runs take
  roughly 0.5–2 GB of Postgres.

## 3. Time

- Each run costs about 4 s of process startup (the in-process driver; the gateway path would cost
  ~25 s), plus model latency.
- Typical runs take 10–90 s. With concurrency 4, an 84-run experiment finishes in roughly 10–20 minutes.
- Throughput scales linearly with concurrency until the provider's rate limits bite. 429s are retried
  with backoff and never counted as agent failures.
