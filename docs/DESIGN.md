# Design: Agent Evals Platform for Hermes Agent

**Contents:** 1. Problem and goals · 2. Architecture · 3. Lifecycle of a run · 4. Data model ·
5. Key decisions · 6. Scale, latency and cost · 7. Reliability · 8. Security · 9. Observability ·
10. Testing · 11. Extending · 12. Future work

Related: [LIMITS.md](LIMITS.md) (what this does not do), [COSTS.md](COSTS.md) (cost model),
[README](../README.md) (setup and assumptions).

## Summary

The platform answers one question with evidence: **"I changed my agent. Is the new version actually
better than the old one, and how sure are we?"** A change can be a different model, a skill, memory,
tools or step limits.

Hermes is the engine that runs the agent. The platform runs the experiment around it:
1. It runs the same tasks under each agent version, in isolated Hermes sandboxes, on a durable
   Postgres-backed queue.
2. It grades every answer automatically.
3. It compares the versions **paired by task**, with a confidence interval, a permutation p-value and a
   plain-language verdict: *better*, *worse* or *no clear winner yet*.
4. It keeps every run inspectable down to the tool call, so each number can be traced back to what the
   agent actually did.

It is a single NestJS process (API + worker pool + built Vue UI) plus Postgres, started with
`docker compose up`.

## 1. Problem and goals

A change to an agent is an intervention. We want its effect on task success, separated from three kinds
of noise:

1. **Sampling noise in the agent.** The same config on the same task can pass once and fail once.
2. **Task selection.** A handful of tasks can make any change look good or bad.
3. **Measurement failures.** Rate limits, provider 5xx errors and crashed processes can masquerade as
   regressions.

Every design choice below is aimed at controlling one of those three, or at making a number traceable to
the runs behind it.

### Goals (mapped to the assignment)

| Requirement | How it is met | Where |
|---|---|---|
| Define tasks and their scoring | YAML suites with fixtures, 11 grader types, weights, required graders and a pass threshold | `suites/`, `packages/shared/src/schemas.ts`, `apps/api/src/scoring/` |
| Define agent configs (model, skills, memory, tools) | YAML or UI. Model, Hermes toolsets, skills (discoverable or preloaded), seeded memory, max turns | `configs/`, `skills/`, Agent versions screen |
| Run tasks under each config | Durable queue, isolated Hermes sandbox per run, retries for infra failures only | `apps/api/src/runner/`, `runtime/hermes_driver.py` |
| Is one config better, and how confident? | Paired task-level statistics, Holm correction, minimum detectable effect, plain verdict | `apps/api/src/analysis/`, Results screen |
| Inspect why a run passed or failed | Per-check reason and evidence, full trace, transcript, files written, same task under the other version | Run screen |
| Runs locally with one command | `docker compose up --build` | `docker-compose.yml`, `Dockerfile` |
| Sample task set | 14 tasks in three groups: skills, memory, everyday work as a regression guard | `suites/ops-agent-core/` |

### Non-goals (for this version)
- Multi-tenant SaaS: there is no authentication, and it is meant for a trusted network
  (see [LIMITS.md](LIMITS.md)).
- Authoring tasks in the UI. Tasks live in git so they get review and history.
- Online or production traffic evaluation. This platform runs offline, controlled experiments.
- Learned memory across runs. Memory is seeded per run, which keeps runs independent (§5.4).

## 2. Architecture

```mermaid
flowchart LR
  subgraph Definitions["Definitions as code (git)"]
    S[suites/*/suite.yaml<br/>tasks/*.yaml + fixtures + hidden checks]
    C[configs/*.yaml]
    K[skills/*/SKILL.md]
  end
  subgraph App["app container (NestJS + built Vue UI)"]
    CAT[Catalog sync<br/>zod-validated, content-hashed]
    EXP[Experiments service<br/>snapshot + interleaved plan + cost gate]
    Q[(Postgres<br/>runs = durable queue)]
    RUN[Runner pool<br/>SKIP LOCKED claims, leases]
    SB[Per-run sandbox<br/>HERMES_HOME + workspace]
    DRV[hermes_driver.py<br/>Hermes AIAgent in-process]
    GR[Graders<br/>deterministic + command + LLM judge]
    AN[Analysis<br/>paired stats, verdicts]
    API[REST API + /metrics]
  end
  UI[Vue 3 UI]
  OR[(OpenRouter)]
  S & C & K --> CAT --> Q
  UI --> API --> EXP --> Q
  Q --> RUN --> SB --> DRV --> OR
  DRV -- JSONL events --> RUN
  RUN --> GR --> Q
  GR -. llm_judge .-> OR
  Q --> AN --> API
```

### Components

| Component | Responsibility | Code |
|---|---|---|
| Shared schemas | zod schemas and DTOs for suites, tasks, graders, configs and the API. The same validation runs in the API, the catalog loader and the UI | `packages/shared/src/` |
| Catalog | Loads suites, configs and skills from disk, validates them, content-hashes them and upserts them on boot or on reload | `apps/api/src/catalog/` |
| Experiments | Estimate cost, enforce the budget, snapshot configs and tasks, plan the interleaved run order, cancel, retry, export | `apps/api/src/experiments/` |
| Runner | Worker pool: claim, lease, sandbox, execute, classify, grade, persist, recover | `apps/api/src/runner/` |
| Agent adapters | `HermesAdapter` spawns the driver and parses its JSONL stream; `MockAdapter` gives offline demos and tests | `apps/api/src/agent/` |
| Hermes driver | Python process that hosts Hermes' `AIAgent` for one conversation and streams events | `runtime/hermes_driver.py` |
| Scoring | 11 graders, weighted aggregation, LLM judge | `apps/api/src/scoring/` |
| Analysis | Wilson, cluster bootstrap, sign-flip permutation test, Holm, MDE, verdict | `apps/api/src/analysis/` |
| Pricing | OpenRouter list prices, cached for 6 h; cost per run | `apps/api/src/pricing/` |
| System | Health, Prometheus metrics, model list | `apps/api/src/system/`, `apps/api/src/metrics/` |
| UI | Four main screens (Experiments, New experiment, Results, Run) plus Tasks and Agent versions | `apps/web/src/` |

### Deployment shape
There is one deployable (`app`) plus Postgres. The API, the static UI and the worker pool run in the same
process. `RUNNER_ENABLED=false` gives an API-only instance, and N more containers with the runner enabled
scale the workers horizontally. Instances share nothing except the database. The runtime image contains
Node 22, Python 3.14 and Hermes, installed from its lockfile at a pinned commit.

## 3. Lifecycle of a run

1. **Plan.** `POST /experiments` validates the request, estimates the cost and refuses it above
   `EXPERIMENT_BUDGET_USD`. It snapshots each config (with its spec hash) and each task, then writes one
   `runs` row per (task, arm, repeat) in an **interleaved, seeded-random order** (§5.7).
2. **Claim.** A worker runs `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED LIMIT 1)`. This sets
   `status = running`, increments `attempt` and starts a 90 s lease, renewed every 30 s while the agent
   works.
3. **Sandbox.** The worker creates `DATA_DIR/runs/<id>-<attempt>/`:
   - `home/` becomes the run's `HERMES_HOME`, holding `config.yaml`, any seeded `memories/MEMORY.md` and
     `USER.md`, and **only** the config's skills;
   - `workspace/` holds the task fixtures and becomes the agent's working directory.
4. **Execute.** `python hermes_driver.py` runs with an allow-listed environment (no `DATABASE_URL`, no
   platform secrets). It reads one JSON request on stdin and streams JSONL on stdout: `init`, `text`,
   `tool_use`, `tool_result`, `transcript`, `result`. Events are persisted every 2 s, so a run in progress
   can be watched live. A hard timeout kills the whole process group.
5. **Classify.** The worker separates infra failures from agent failures (§5.6). Infra failures are
   re-queued with exponential backoff and jitter (10 s, 20 s, 40 s, … capped at 5 min), up to
   `RUN_MAX_ATTEMPTS`.
6. **Grade.** Graders run in order against the final answer and the workspace. The weighted score,
   required graders and the threshold together decide pass or fail. Every grader stores a reason and its
   evidence.
7. **Persist and clean up.** The worker stores a snapshot of the workspace (text files, truncated), the
   token counts and the cost, then deletes the sandbox. When the experiment's last run finishes, the
   experiment completes.

If a worker crashes, its lease expires and a recovery sweep (every 30 s) returns the run to the queue. On
graceful shutdown, runs in flight are handed back immediately.

## 4. Data model

| Table | Holds | Notes |
|---|---|---|
| `suites` | Suite metadata, defaults, `content_hash` | Hash covers the YAML and every fixture |
| `tasks` | Task spec per suite | Synced from YAML |
| `agent_configs` | Config `spec` (JSONB), `spec_hash`, `source` (`file` or `api`) | File configs are read-only in the UI |
| `experiments` | Name, suite id and hash, repeats, notes, status, timestamps | |
| `experiment_arms` | One row per compared version, with `config_snapshot` and the baseline flag | The snapshot makes results immutable |
| `runs` | One row per (task, arm, repeat): status, attempt, lease, `available_at`, task snapshot, prompt, final answer, tokens, cost, workspace snapshot | **Also the work queue** (§5.3) |
| `run_events` | The JSONL stream, keyed by (run, attempt, seq) | Attempts are kept apart, so a retry never mixes traces |
| `grader_results` | Per-grader score, pass, reason, evidence | Drives the "why" on the Run screen |

Analysis is computed on read from `runs` and `grader_results`. Nothing derived is stored, so a fix to the
statistics applies to every past experiment.

## 5. Key decisions

Each decision gives the choice, the reason, the alternatives considered, and the cost of the choice.

### 5.1 A modular monolith (one NestJS process), not services
- **Choice.** API, workers and UI ship as one process, in modules with clear boundaries (catalog,
  experiments, runner, scoring, analysis).
- **Why.** It is a team-of-one product that must run locally with one command. One process means one
  log stream, one deploy and no network contracts to version.
- **Alternatives.**
  - Separate API and worker services with a broker: more moving parts for no gain at this scale.
  - Serverless functions: a bad fit for 10 s to 5 min agent runs that need a local sandbox and Python.
- **Cost.** Workers and API share a CPU budget. This is mitigated by `RUNNER_ENABLED`: the same image
  runs as an API-only instance or a worker-only instance when it needs to scale.

### 5.2 Integrate Hermes in-process through a driver, not `hermes chat`
- **Choice.** `runtime/hermes_driver.py` constructs Hermes' `run_agent.AIAgent` directly, attaches stream
  and tool callbacks, preloads skills through Hermes' own `build_preloaded_skills_prompt`, and runs one
  conversation.
- **Why.** I started with `hermes chat --query-file - --format stream-json` and measured it inside the
  container. Every call routes through a gateway daemon started per `HERMES_HOME`:
  - about **22–26 s of cold start** per run (a warm gateway takes about 2 s);
  - the daemon **lingers** after the turn;
  - the gateway refuses to run as root;
  - the first run syncs 44 bundled skills into the home.

  Isolation needs a fresh `HERMES_HOME` per run, so the CLI would pay that cost every time. The driver
  starts in **about 4 s with no daemon**. It also emits the **full message transcript**, which the CLI's
  stream-json mode does not expose. Hermes' own prints go to stderr, so stdout stays a clean protocol
  channel.
- **Alternatives.**
  - The `hermes chat` CLI: rejected for the reasons above.
  - One long-lived gateway shared by all runs: fast, but runs would share one home, and with it skills
    and memory. That breaks isolation.
  - Re-implementing the agent loop: then we would no longer be evaluating Hermes.
- **Cost.** The driver depends on Hermes internals. The Hermes commit is pinned, the driver is about 175
  lines in one file, and the `AgentAdapter` interface means a different runtime can be swapped in.

### 5.3 Postgres is the queue
- **Choice.** The `runs` table is the queue. Claims use `FOR UPDATE SKIP LOCKED`; leases, backoff
  (`available_at`) and recovery are plain columns.
- **Why.** The workload is hundreds of long jobs (10 s to 5 min each), not millions of short ones. A table
  gives durability across restarts, exactly-once claims, leases and introspection with plain SQL. It is
  also the system of record, so there is no dual write between a broker and the database.
- **Alternatives.**
  - BullMQ or Redis: another service to run, plus two sources of truth.
  - Temporal: excellent for long workflows, but heavy for a one-command local tool.
  - SQS or Pub/Sub: cloud-only, which conflicts with running locally.
  - An in-memory queue: loses work on restart.
- **Cost.** Throughput tops out at thousands of claims per second, far above what agent runs need. If
  that ever binds, the claim logic sits behind one service.

### 5.4 A fresh `HERMES_HOME` per run, with explicit skills and memory
- **Skills.** Each run sees exactly the skills its config declares. Otherwise a "no skills" baseline would
  quietly have dozens of bundled ones.
- **Memory.** Memory is **seeded from the config**, not accumulated across runs. Accumulated memory would
  make run *k* depend on runs 1…k−1 and break the independence the statistics need. This measures
  whether the agent *uses* memory well, not whether it *learns* (see LIMITS.md).
- **Side effects off.** Hermes' post-turn background review (which writes memories and skills) is
  disabled, memory nudges are off, and stray context files (`AGENTS.md`, `SOUL.md`) are skipped.
- **Alternative.** Reuse one home and reset it between runs. That is cheaper, but a missed reset silently
  contaminates results.

### 5.5 Statistics: the task is the unit
- **Choice.** Average repeats within each task first. Then compare versions **paired by task**:
  - the confidence interval is a paired bootstrap over tasks;
  - the p-value is a **sign-flip permutation test**: exact up to 16 tasks, Monte Carlo (20,000) above;
  - p-values are Holm-adjusted when there are several new versions;
  - per-version pass rates use a Wilson interval, which stays sensible at 0/n and n/n.
- **Verdict.** *Better* or *Worse* only when the adjusted p is below 0.05 **and** the CI excludes 0, with
  at least 5 paired tasks. Otherwise the verdict is *No clear winner yet*, reported together with the
  **minimum detectable effect** (≈ 2.8·σ_d/√n). "We can't tell yet" is reported as precisely as a win.
- **Too few tasks.** With fewer than 5 paired tasks there is no verdict and no p-value. The UI still
  states the observed direction ("did better in this small test") with an *Early result · not proven
  yet* label, and the experts view shows no interval from a single task.
- **Power of the sample suite.** The sign-flip test can only reach p < 0.05 when at least 6 tasks change
  (2/2⁶). The suite has 4 skill and 3 memory tasks, so it can show those effects but not prove them on
  their own (LIMITS.md, EXPERIMENT.md §4).
- **Why.** Treating 84 runs as 84 independent samples overstates confidence, because repeats of one task
  are correlated. Pairing removes task difficulty from the comparison. The permutation test needs no
  normality assumption, which matters for differences bounded in [−1, 1] with many ties.
- **Alternatives.**
  - A two-proportion z-test on runs: ignores clustering and gives false confidence.
  - A t-test on task differences: assumes normality that small, tied samples don't have.
  - Mixed-effects or Bayesian models: more expressive, but harder to explain and to check.
- **Cost.** Small suites give wide intervals. That is honest, and the UI says it directly ("add tasks or
  repeats"). All resampling uses a seeded PRNG, so the same data always gives the same answer. A test
  asserts that 30 repeats of one flipped task do **not** produce significance.

### 5.6 Infra failure is not agent failure
`classify.ts` sorts each outcome into one of three buckets:
- **Permanent infra:** 401 or 402, unknown model, no provider configured, a bad driver request. Not
  retried.
- **Transient infra:** 429, 5xx, connection errors, a crash before the `result` record. Retried with
  backoff.
- **Agent result:** wrong answer, iteration budget exhausted, timeout. A timeout counts as an agent
  failure on purpose, because a slow agent is a product problem.

Infra errors that persist are **excluded** from the statistics and shown separately, with a "Try them
again" action. Without this split, a rate-limit burst during one arm would read as a regression.
Verified in practice: running with an account that had no credits produced permanent infra errors
(HTTP 402) that were not retried and not counted.

### 5.7 Interleaved, randomised schedule
Runs are ordered repeat-major. Tasks are shuffled within each repeat and arms are shuffled within each
task, with a seed. Every version runs every task at roughly the same time, so provider drift (latency,
throttling, silent model updates) lands on all versions equally. **Alternative:** run arm A, then arm B.
That is simpler, but any drift during the experiment gets attributed to the change.

### 5.8 Definitions as code, with immutable snapshots
- **Sync.** Suites, configs and skills are files, validated by the same zod schemas the UI uses. They are
  synced on boot or with `POST /catalog/reload`. A suite's hash covers its YAML and every fixture.
- **Snapshots.** An experiment snapshots its configs and each run snapshots its task. Editing a file
  later never changes a past result.
- **UI-created versions** live in the database; file versions are cloned to be edited.
- **Alternative.** Database-only definitions edited in the UI: friendlier at first, but tasks lose code
  review, diffs and history, which are what make an evaluation trustworthy.

### 5.9 Graders: deterministic first, judge last
- **Choice.** Most tasks are graded deterministically: exact values, numbers with a tolerance, JSON
  fields, files, or hidden test scripts that run from `$SUITE_DIR` and so are never visible in the
  agent's workspace. The LLM judge is used only where quality is open-ended (one task).
- **Judge controls.** It runs at temperature 0 with a fixed rubric, and the judge model is recorded on
  every result. A hard constraint is always checked deterministically next to it. A judge failure is an
  infra error, never a score of 0.
- **Self-test.** Each task's reference solution must pass, and an empty workspace must fail.
- **Alternative.** An LLM judge for everything: easy to write, but noisy, costly and itself a model whose
  drift would contaminate the comparison.

### 5.10 Plain-language UI, answer first
- **Choice.** The UI is built around the product question, not the statistics. Results lead with:
  - the answer ("The new version is better", "… is worse", "No clear winner yet", or with too few tasks
    "did better / worse in this small test" plus an *Early result · not proven yet* label);
  - a scoreboard bar per version, split into passed and failed so a 0% version is still visible;
  - a *How sure are we?* meter, which phrases the p-value as odds of luck ("a gap like this could come
    from luck about 1 in 4 times; we need less than 1 in 20");
  - *What should I do?*, which phrases the MDE as a next step;
  - a task-by-task table ("Fixed by new version", "Broken by new version").

  The exact statistics (CIs, adjusted p, MDE, forest plots, per-category rates, the full config diff)
  sit under *Details for experts*. The Run screen reads as a story: result and why, what we asked, what
  it answered, how we checked it, every step. The wording rules live in one tested module
  (`apps/web/src/plain.ts`).
- **Why.** The person deciding whether to ship a change is often not a statistician. A verdict they
  misread is worse than no verdict.
- **Alternative.** A metrics dashboard with tables of p-values. That is accurate, but it hides the
  answer. That was this UI's first version, and users found it hard to read.
- **Choosing tasks.** The create form defaults to all tasks. Unticking *Use all tasks* opens a picker
  grouped like the Tasks page, with Select all / Clear all and a toggle per group.
- **Cost.** The create form compares exactly two versions. The API still accepts up to six (with Holm),
  and the Results screen labels extra versions *Version B, C, …*.

### 5.11 Everything in one Docker image
- **Choice.** One image with Node 22, Python 3.14 and Hermes, installed with `uv sync --frozen` at a
  pinned commit, plus Postgres in Compose.
- **Why.** "Runs with one command" and reproducibility. A plain `pip install` of Hermes failed on a
  dependency conflict that Hermes' own lockfile overrides resolve. Agents run shell commands, so they
  belong inside a container anyway (§8).
- **Alternative.** A host install. That is possible for development (`npm run dev` against the
  dockerised DB), but agents would then act on the host machine.

## 6. Scale, latency and cost

- **Latency per run:** about 4 s of driver startup plus model time. Typical runs take 10–120 s. In the real
  experiment, runs took 20 s to 2 min 4 s, with a median of about 56 s (EXPERIMENT.md).
- **Throughput:** `RUNNER_CONCURRENCY` (default 4) agents per instance. An 84-run experiment (14 tasks ×
  2 versions × 3 repeats) takes roughly 10–20 minutes. It scales linearly with more worker instances
  until the provider's rate limits bind. A 429 is retried with backoff and never counted as a failure.
- **Footprint:** an agent process is mostly waiting on the network (about 150–300 MB RSS). Storage is
  about 20–200 KB per run (trace, transcript, workspace snapshot).
- **Cost control:**
  - an estimate before every experiment (measured averages once 5 or more runs of the model exist, else
    a conservative default);
  - a **hard refusal above `EXPERIMENT_BUDGET_USD`**;
  - per-run caps on turns and wall-clock time;
  - live spend per run, version and experiment, also exported as a Prometheus counter.

  A full 84-run experiment costs about $0.20–$1 on small models and about $8–9 on frontier models
  (details in [COSTS.md](COSTS.md)).

## 7. Reliability and failure modes

| Failure | What happens |
|---|---|
| Provider 429 / 5xx / network error | Transient infra. Re-queued with backoff and jitter, up to 3 attempts, then excluded and shown as "could not run" |
| Bad key / no credits / unknown model | Permanent infra. Fails fast, not retried, excluded, with a clear message |
| Agent hangs or loops | Turn cap plus wall-clock timeout. The whole process group is killed, and the run counts as an agent failure |
| Worker crash or container restart | Lease expires (90 s). A recovery sweep re-queues the run, and the attempt counter keeps the traces apart |
| Graceful shutdown (deploy) | Runs in flight are handed back to the queue immediately |
| LLM judge fails | Infra error, not a score of 0 |
| Budget would be exceeded | Experiment refused before any run starts |
| Database not ready at boot | Connection retried up to 30 times; migrations run automatically once connected. After that the process exits and Compose restarts it |
| Invalid suite, config or skill file | Reload is rejected with the file and field named, and nothing is written, so the previous catalog stays in use. At boot, the app refuses to start with the same message |

## 8. Security model
- **Agents run inside the app container.** Hermes' terminal and file tools act on the container, never on
  the host. Compose caps the container at 4 CPUs, 4 GB of memory and 1024 PIDs, with
  `no-new-privileges`, and the app runs as a non-root user.
- **Allow-listed environment.** The agent process receives only `PATH`, locale settings, `HERMES_HOME` and
  the OpenRouter key. The database URL never reaches the agent.
- **Approvals.** Hermes' approval prompts are bypassed (`HERMES_YOLO_MODE`), because nobody is present to
  answer them. The sandbox is the mitigation; LIMITS.md lists what that does *not* protect against
  (shared container, no egress control).
- **Paths.** Fixture and grader paths are checked so they cannot escape the suite or workspace roots.
- **Secrets.** The key lives in `.env`, which is git-ignored, and is never logged or shown in the UI. The
  health check reports only whether a key is present.

## 9. Observability
- **Logs:** structured (pino, JSON in production). Runner messages carry the run id and attempt.
- **Metrics:** `GET /api/metrics` (Prometheus) covers:
  - runs finished, by status, error kind and model;
  - retries;
  - a run-duration histogram;
  - tokens, cost and active agents.
- **Health:** `/api/health` reports the database, the Hermes version, whether a key is present and runner
  load. The UI folds this into one status light (Ready / No AI key / Not ready).
- **Per-run forensics:** every event, grader reason and workspace file is kept and viewable, which is the
  main debugging tool for "why did this fail?".

## 10. Testing
- **API (79 tests):**
  - statistics: known values, edge cases, and the "flaky task is not significant" property;
  - each grader type;
  - JSONL stream parsing and failure classification;
  - sandbox construction and run scheduling;
  - a **suite self-test**: every task's reference solution passes and an empty workspace fails.
- **Web (11 tests):** formatting and the plain-language mapping (verdicts, "how sure", task outcomes,
  check descriptions).
- **End to end:** the offline mock versions run a full experiment (84 runs) through the real queue,
  sandbox, graders and analysis without an API key. Real Hermes runs were verified with a free
  OpenRouter model (EXPERIMENT.md). The committed result bundles were checked to import into an empty
  database on first start.

## 11. Extending
- **New grader:** add a schema to `GraderSpecSchema` (shared), a `case` in `graders.ts`, a plain
  description in `plain.ts`, and a test.
- **New agent runtime:** implement `AgentAdapter.run()`. See `mock.adapter.ts` for the minimal contract.
- **New provider:** extend the `provider` enum and pass its credentials through the allow-listed
  environment.
- **New config dimension** (e.g. system prompt or temperature): add the field to `AgentConfigSpecSchema`,
  pass it through `buildDriverRequest` and the driver, and add it to the "what changed" list.

## 12. Future work
In rough priority order:
1. **Per-run container isolation** (one short-lived container or gVisor sandbox per run) and network
   egress rules per task.
2. **Sequential testing** (e.g. always-valid p-values) so an experiment can stop early once the answer is
   clear, saving cost.
3. **Per-provider rate-limit awareness**, so concurrency adapts to 429s instead of only backing off.
4. **More config dimensions**: system prompt, temperature, reasoning effort.
5. **Authentication and roles**, then scheduled regression runs against `main` with alerts when a
   version gets worse.
6. **Cached analysis** for large experiment lists, and retention policies for traces.
