# Design: Agent Evals Platform

## 1. Problem framing

A change to an agent (a new model, a new skill, memory switched on) is an intervention. We want to know
its effect on task success, separated from three kinds of noise:

1. **Sampling noise in the agent.** The same config on the same task can pass once and fail once.
2. **Task selection.** A handful of tasks can make any change look good or bad.
3. **Measurement failures.** Rate limits, provider 5xx errors and crashed processes can masquerade as
   regressions.

The platform is designed around controlling those three sources, and around making every number
traceable back to an individual run you can read.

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

There is one deployable (`app`) plus Postgres. The API, the static UI and the worker pool all run in the
same process. Setting `RUNNER_ENABLED=false` gives an API-only instance, and N more containers with the
runner enabled scale the workers horizontally. They share nothing except the database.

### Lifecycle of a run

1. **Plan.** `POST /experiments` validates the request, estimates the cost and refuses it above
   `EXPERIMENT_BUDGET_USD`. It snapshots each config (and its spec hash) and each task into the database,
   then writes one `runs` row per (task, arm, repeat) with an **interleaved, seeded-random order**.
2. **Claim.** A worker runs
   `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED LIMIT 1)`, which sets `status = running`,
   increments `attempt` and starts a 90 s lease that is renewed every 30 s while the agent works.
3. **Sandbox.** The worker creates `DATA_DIR/runs/<id>-<attempt>/`:
   - `home/` becomes the run's `HERMES_HOME`, holding `config.yaml`, any seeded `memories/MEMORY.md` and
     `USER.md`, and **only** the config's skills;
   - `workspace/` holds the task fixtures and becomes the agent's working directory.
4. **Execute.** `python hermes_driver.py` runs with an allow-listed environment (no `DATABASE_URL`, no
   platform secrets). It receives a JSON request on stdin and streams JSONL on stdout: `init`, `text`,
   `tool_use`, `tool_result`, `transcript`, `result`. Events are persisted every 2 s, so a run in
   progress can be watched live. A hard timeout kills the whole process group.
5. **Classify.** The worker decides between infra and agent failure (§3.4). Infra failures are re-queued
   with exponential backoff and jitter, up to `RUN_MAX_ATTEMPTS`.
6. **Grade.** Graders run in order against the workspace and the final answer. The weighted score,
   required graders and the threshold together decide pass/fail. Every grader stores a reason and its
   evidence.
7. **Persist and clean up.** The worker stores a snapshot of the workspace (text files, truncated),
   the token counts and cost, then deletes the sandbox. When the experiment's last run finishes, the
   experiment completes.

If a worker crashes, its lease expires and the run returns to the queue. On graceful shutdown, runs in
flight are handed back immediately.

## 3. Key decisions

### 3.1 Integrate Hermes in-process via a driver, not `hermes chat`
I first used `hermes chat --query-file - --format stream-json`. Measurements inside the container showed
that every `chat` call routes through a gateway daemon started per `HERMES_HOME`:
- about **22–26 s of cold start** per run (a warm gateway takes ~2 s);
- the daemon **lingers** after the turn (`gateway run --idle-exit`);
- the gateway refuses to run as root.

Isolation requires a fresh `HERMES_HOME` per run, so that cost would be paid every time.
`runtime/hermes_driver.py` instead does what Hermes' docs recommend for embedding: it constructs
`run_agent.AIAgent` directly, attaches stream and tool callbacks, preloads skills through Hermes' own
`build_preloaded_skills_prompt`, and runs one conversation.
- **Startup:** about 4 s, with no daemon.
- **Trace:** it also emits the **full message transcript**, which the CLI's stream-json mode does not
  expose.
- **Isolation:** the driver redirects Hermes' own prints to stderr, so stdout stays a clean protocol
  channel.
- **Trade-off:** the driver depends on Hermes internals. The commit is pinned, and the driver is about
  150 lines in one place.

### 3.2 A fresh `HERMES_HOME` per run, with explicit skills and memory
- **Skills.** A first CLI run of Hermes syncs **44 bundled skills** into the home. With a fresh home and
  the driver, the agent sees exactly the skills its config declares. Otherwise a "no skills" baseline
  would quietly have dozens.
- **Memory.** Memory is seeded from the config rather than accumulated across runs. Accumulated memory
  would make run *k* depend on runs *1…k−1* and break the independence that the statistics need.
- **Background review off.** Hermes' post-turn background review writes memories and skills; it is
  disabled (`skip_background_review`). Memory nudges are off too (`nudge_interval: 0`).
- **No stray context files.** The workspace never contains `AGENTS.md` or `SOUL.md`, and
  `skip_context_files` is set as well.

### 3.3 Statistics: the task is the unit
Reporting 84 runs as 84 independent samples overstates confidence. Repeats of a task are correlated, so
the analysis follows four rules:
- **Per-arm pass rate:** a Wilson 95% interval. It stays sensible at 0/n and n/n, where the Wald
  interval collapses.
- **Per-arm mean score:** a bootstrap that resamples *tasks* (a cluster bootstrap).
- **Comparison (candidate − baseline):** compute each task's pass-rate difference, averaged over
  repeats. Then:
  - the CI is a paired bootstrap over tasks;
  - the p-value is a **sign-flip permutation test**, exact up to 16 tasks (2^16 patterns) and Monte Carlo
    above that. It makes no normality assumption, which matters for differences bounded in [−1, 1] with
    many ties;
  - with several candidate arms the p-values are **Holm-adjusted**.
- **Verdict:** *Better* or *Worse* only when the adjusted p is below 0.05 **and** the CI excludes 0, with
  at least 5 paired tasks. Otherwise the answer is *No detectable difference*, together with the
  **minimum detectable effect** (≈ 2.8·σ_d/√n). "We can't tell" is reported as precisely as a win.

All resampling uses a seeded PRNG, so the same data always produces the same intervals. A test asserts
that 30 repeats of one flipped task do **not** produce significance.

### 3.4 Infra failure is not agent failure
`classify.ts` maps outcomes into three buckets:
- **Permanent infra:** 401/402, unknown model, no provider configured, a bad driver request. Not
  retried.
- **Transient infra:** 429, 5xx, connection errors, a crash before the `result` record, a driver
  exception. Retried with backoff.
- **Agent result:** iteration budget exhausted, a wrong answer, a timeout. A timeout counts as an agent
  failure on purpose, because a slow agent is a product problem.

Infra errors that persist are **excluded** from the statistics and shown as such. Without this split, a
rate-limit burst during one arm would read as a regression.

### 3.5 Interleaved, randomised schedule
Runs are ordered repeat-major. Tasks are shuffled within each repeat and arms are shuffled within each
task, so every arm runs every task at roughly the same time. Provider drift (latency, throttling, silent
model updates) then lands on all arms equally, instead of biasing whichever arm ran last.

### 3.6 Definitions as code, with immutable snapshots
- **Sync.** Suites, configs and skills are files, validated by the same zod schemas the UI uses
  (`packages/shared`). On boot or `POST /catalog/reload` they are synced to Postgres, and a suite's
  content hash covers its YAML and every fixture.
- **Snapshots.** An experiment snapshots its configs (with spec hash) and each run snapshots its task.
  Editing a file later never changes a past result.
- **UI-created configs** live in the database. File configs are read-only in the UI (clone to edit).

### 3.7 Graders: deterministic first, judge last
Most sample tasks are graded deterministically: exact values, JSON paths, or hidden test scripts that run
from `$SUITE_DIR` and so are never visible in the agent's workspace. The LLM judge is used only where
quality is open-ended. It runs at temperature 0 with a fixed rubric, the judge model is recorded on
every result, and a hard constraint (such as a voucher code) is always checked deterministically
alongside it. If the judge itself fails, that is an infra error, never a score of 0.

### 3.8 Postgres as the queue
The workload is a few hundred long-running jobs (10 s to 5 min each), not millions of short ones. A table
gives:
- durability across restarts;
- exactly-once claims (`SKIP LOCKED`);
- leases and backoff (`available_at`);
- and introspection with plain SQL;

all without adding Redis or a broker. The same table is the system of record, so there is no dual-write
problem.

### 3.9 Observability
- **Logs:** structured (pino, JSON in production).
- **Metrics:** `GET /api/metrics` exposes Prometheus metrics: runs finished by status/error kind/model,
  retries, run-duration histogram, tokens, cost and active agents.
- **Health:** `/api/health` reports the DB, the Hermes version and whether a key is configured. The UI
  shows the same signals in its sidebar.

### 3.10 UI
Plain Vue 3 with no component library. The charts are small SVG components (forest plot, delta-with-CI,
task heat-matrix) built to a validated colour palette, in light and dark mode:
- arm colours follow arm order;
- status colour is always paired with an icon and a label;
- the matrix uses a single-hue ramp and prints exact counts in each cell.

The run page leads with a one-sentence *"why this result"* derived from the grader outcomes, followed by
each grader's reason and evidence, the trace, the files and the sibling runs.

## 4. Security model
- **Agents run inside the app container.** Hermes' terminal and file tools act on the container, never
  the host. Compose caps the container at 4 CPUs, 4 GB of memory and 1024 PIDs, with `no-new-privileges`,
  running as a non-root user.
- **Allow-listed environment.** The agent process receives only `PATH`, locale settings, `HERMES_HOME`
  and the OpenRouter key. The database URL never reaches the agent.
- **Approvals.** Hermes' approval prompts are bypassed (`HERMES_YOLO_MODE`), because nobody is present
  to answer them. The sandbox is the mitigation; see LIMITS.md for what that does *not* protect against.
- **Paths.** Fixture and grader paths are checked so they cannot escape the suite or workspace roots.

## 5. Extending
- **New grader:** add a schema to `GraderSpecSchema` (shared), add a `case` in `graders.ts`, and add a
  test.
- **New agent runtime:** implement `AgentAdapter.run()` (see `mock.adapter.ts` for the minimal
  contract).
- **New provider:** extend the `provider` enum and pass its credentials through the allow-listed
  environment.
