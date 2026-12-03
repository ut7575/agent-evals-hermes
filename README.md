# Agent Evals: does this agent change make it better?

A platform for answering one question with evidence: **when we change the model, add a skill, or turn on
memory, did the agent get better, worse, or stay the same, and how sure are we?** It is built on
[Hermes Agent](https://github.com/NousResearch/hermes-agent) (NestJS + Vue 3 + TypeScript, Postgres).

- **Tasks and scoring as code.** Suites are YAML with fixtures and 11 grader types: exact, numeric, regex,
  JSON fields, files, hidden test scripts, tool-use assertions and an LLM judge. Weights, required graders
  and a pass threshold control how a task is scored.
- **Agent configs.** Model, Hermes toolsets, skills (discoverable or preloaded) and seeded persistent
  memory. Define them in YAML or in the UI.
- **Experiments.** Every task × config × repeat runs in an isolated Hermes sandbox, on a durable Postgres
  queue with retries for infrastructure failures only.
- **Verdict with confidence.** The comparison is paired by task. You get a bootstrap CI on the
  pass-rate difference, an exact permutation p-value, a Holm correction across arms and the minimum
  detectable effect. The answer is *Better*, *Worse* or *No detectable difference*, never just two
  percentages side by side.
- **Run inspector.** For any run you can see why it passed or failed: each grader's reason and evidence,
  the full tool-call trace, the model transcript, the files the agent wrote, and the same task under the
  other config.

> **Real experiment** ([docs/EXPERIMENT.md](docs/EXPERIMENT.md)): three single-change comparisons on real
> Hermes runs (free Nemotron model). Each is one task, so the platform reports it as an *early result, not
> proven yet*:
>
> | Change | Target task | Old → New |
> |---|---|---|
> | + company skills | Quote a parcel with Quokka Freight pricing | ✕ → ✓ (opened `qf-pricing`, answered 58.60) |
> | + seeded memory | Recall the payments service key | ✕ → ✓ (answered PAY-7781 from memory, no tool calls) |
> | − terminal tool | Fix failing unit tests | ✓ → ✕ (edited blind, ran out of steps) |
>
> The results are committed in `results/` and imported into the UI on first start, so they can be
> inspected without a key.

## Quick start (one command)

Requires Docker (Compose v2).

```bash
cp .env.example .env          # then set OPENROUTER_API_KEY=sk-or-...  (optional for offline demo)
docker compose up --build     # → http://localhost:3000
```

The first build takes about 5 minutes, because it installs Hermes Agent from its lockfile at a pinned
commit. Without a key you can still:

- browse the three committed real experiments (every run, trace and check);
- run the **mock** configs (`mock-weak` vs `mock-strong`), which exercise the whole pipeline offline at no cost.

Real Hermes configs fail fast as *infrastructure errors* until a key is set.

### Run an experiment
The UI has four screens, all in plain language:

1. **Experiments (home).** What the platform is for, plus recent experiments with a one-line result
   ("New version is better", "No clear winner yet").
2. **New experiment.** Four questions: the *old version*, the *new version* (the page lists what you
   changed), the tasks, and how many times to run each task (3 is recommended). The run count and an
   estimated cost appear before you start; `EXPERIMENT_BUDGET_USD` sets a hard cap.
3. **Results.** The answer first ("Is the new version better?"), a two-bar scoreboard, a *How sure are
   we?* meter (the p-value phrased as odds of luck), and *What should I do?*. Below it come the task-by-task
   table ("Fixed by new version", "Broken by new version", …), then cost and speed. The full statistics
   (confidence intervals, p-values, minimum detectable effect, forest plots) sit in **Details for experts**.
4. **One run.** Passed or failed and why, then what we asked, what the agent answered, how we checked it,
   and every step it took. One click jumps to the same task run by the other version.

### Local development (without Docker for the app)
```bash
docker compose up -d db                # Postgres only
npm install
npm run dev                            # API :3000 (watch) + Vite UI :5173 (proxy /api)
```
Real Hermes runs in local dev need a Hermes install. Set `HERMES_PYTHON` to its venv Python
(the driver is `runtime/hermes_driver.py`). Mock configs need nothing.

```bash
npm test          # 84 tests: statistics, graders, adapter/sandbox, suite self-test, UI formatting
npm run typecheck
```

## Repository layout

```
apps/api            NestJS: catalog sync, experiments, durable runner, graders, statistics, metrics
apps/web            Vue 3 + Vite UI (no UI framework; charts are hand-built SVG)
packages/shared     zod schemas for suites/tasks/graders/configs + API response types (one source of truth)
runtime/            hermes_driver.py: runs one Hermes AIAgent conversation in-process, streams JSONL
suites/<id>/        suite.yaml, tasks/*.yaml, fixtures/, checks/ (hidden grader scripts), reference/ (known-good outputs)
configs/*.yaml      agent configurations
skills/<name>/      Hermes skills (SKILL.md) that configs can install
results/*.json      exported experiment bundles, auto-imported on boot
docs/               design, limits, costs, experiment report
scripts/            fixture generator (expected answers are computed, not hand-typed)
```

## Defining tasks

```yaml
# suites/ops-agent-core/tasks/data-sales-summary.yaml
id: data-sales-summary
title: Aggregate revenue by region from CSV
category: data
prompt: |
  `sales.csv` has one row per order ... Write `summary.json` ...
fixtures:
  - { path: sales.csv, from: fixtures/sales.csv }
graders:
  - type: json                      # reads a file the agent wrote
    file: summary.json
    required: true                  # failing it fails the run regardless of other graders
    tolerance: 0.011
    expect: { total_revenue: 85431.22, top_region: Central }
  - type: command                   # hidden checks live outside the agent's workspace
    run: python3 "$SUITE_DIR/checks/verify.py"
passThreshold: 1.0                  # weighted score needed to pass (default: every grader)
```

Grader types: `contains`, `not_contains`, `regex`, `exact`, `numeric`, `json`, `file_exists`, `command`,
`tool_called`, `tool_budget`, `llm_judge`. Each one returns a score from 0 to 1, pass/fail, a one-line
human-readable **reason**, and the evidence behind it.

Every task ships a reference solution. `npm test` checks two things for each task:
- the reference solution passes every grader;
- an untouched workspace fails.

So a broken task is caught before any money is spent on it. That self-test already caught a real
checker bug: a timeline crossing midnight.

## Defining configurations

```yaml
id: haiku-skills
name: Haiku 5.5 · + company skills
model: anthropic/claude-haiku-5.5
toolsets: [file, terminal, skills]
skills: [qf-pricing, qf-incident-report]   # installed into the run's HERMES_HOME
preloadSkills: false                       # agent must discover them (true = inject into system prompt)
memory: { enabled: false }                 # or enabled: true + notes/userProfile to seed MEMORY.md / USER.md
```

## Assumptions

1. **"Better" means a higher task pass rate** on a suite the team trusts. Mean graded score (partial
   credit), cost per run and latency are reported next to it, but they do not drive the verdict.
2. **The task is the unit of evidence.** Repeats reduce noise within a task; they do not add independent
   samples. Small suites therefore give honest, wide intervals.
3. **OpenRouter is the inference provider** (one key, many models, public price list for cost
   accounting). Hermes supports other providers; adding one is a config field plus an env var.
4. **Memory is evaluated as "seeded memory".** Each run gets a fresh `HERMES_HOME` whose `MEMORY.md` and
   `USER.md` are pre-written from the config. This measures whether the agent *uses* what it knows.
   Whether it *learns* across sessions (multi-session tasks) is out of scope for v1; see
   [docs/LIMITS.md](docs/LIMITS.md).
5. **Suite authors are trusted.** `command` graders run shell commands from the suite. Agents are not
   trusted: they run inside the container with an allow-listed environment and no platform secrets.
6. **Hermes is pinned** to commit `9d88be0`. Upgrading Hermes is itself a change you should evaluate.
7. **Costs** are token counts × OpenRouter list price. Provider-side caching discounts are ignored, so
   reported costs are an upper bound.
8. The **sample suite describes a fictional company** (Quokka Freight), so that skill-dependent tasks
   cannot be solved from a model's pre-training.

## Deliverables

| # | Deliverable | Where |
|---|---|---|
| 1 | Source code and README | this repository |
| 2 | Design document: architecture and key decisions | [docs/DESIGN.md](docs/DESIGN.md) |
| 3 | Known limits | [docs/LIMITS.md](docs/LIMITS.md) |
| 4 | Approximate costs | [docs/COSTS.md](docs/COSTS.md) |
| 5 | Results of a real experiment | [docs/EXPERIMENT.md](docs/EXPERIMENT.md), raw data in [results/](results/) |
| 6 | Video of the working system | _link to be added_ |

## API (selection)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/suites`, `/api/suites/:id` | suites and fully resolved tasks |
| GET/POST/PUT/DELETE | `/api/configs[/:id]` | agent configs (file configs are read-only) |
| POST | `/api/experiments/estimate` | run count and cost estimate |
| POST | `/api/experiments` | create and queue an experiment |
| GET | `/api/experiments/:id` | progress, arm stats, comparisons, per-task/category breakdown |
| GET | `/api/runs/:id` | full run: graders, trace, transcript, workspace files |
| POST | `/api/experiments/:id/cancel` · `/retry-errors` | lifecycle |
| GET/POST | `/api/experiments/:id/export` · `/api/experiments/import` | portable result bundles |
| GET | `/api/health`, `/api/metrics` | health; Prometheus metrics |
