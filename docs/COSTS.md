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

**Measured on the real experiment** (`anthropic/claude-haiku-5.5`, $0.10 / $0.50 per M tokens; see
[EXPERIMENT.md](EXPERIMENT.md) for the source numbers):

| | baseline (file, terminal) | + skills |
|---|---|---|
| mean input tokens / run | _see EXPERIMENT.md_ | _see EXPERIMENT.md_ |
| mean output tokens / run | _see EXPERIMENT.md_ | _see EXPERIMENT.md_ |
| mean cost / run | _see EXPERIMENT.md_ | _see EXPERIMENT.md_ |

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
