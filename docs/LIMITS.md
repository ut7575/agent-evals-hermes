# Known limits

These are honest limits of v1, grouped by what they affect. Most have a clear next step.

## Validity of conclusions
- **Small suites give wide intervals.** The sample suite has 14 tasks. A paired design over 14 tasks can
  reliably detect pass-rate differences of roughly 20–30 pp. The UI states this minimum detectable effect
  on every comparison, so smaller real effects show up as "no detectable difference". Next step: suites
  of 50 to 200 tasks.
- **The skill and memory groups are too small for a firm verdict on their own.** The paired sign-flip
  test needs at least 6 tasks that change, all in one direction, to reach p < 0.05 (2/2⁶). The sample
  suite has 4 skill-dependent and 3 memory-dependent tasks, and the other 7 are meant *not* to change.
  So an experiment on skills or memory alone can show the right pattern but cannot prove it, even with
  repeats or a paid model. Repeats reduce noise within a task but do not add tasks. The real experiment
  ([EXPERIMENT.md](EXPERIMENT.md)) ran one task per comparison and is reported as an early result for
  this reason. Next step: at least 8 tasks per group.
- **Free-tier experiments are tiny.** Without purchased OpenRouter credits, free models allow about 50
  requests a day, which is about 10 agent runs. That is enough to check a mechanism, not to measure an
  effect.
- **Pass rate is the only decision metric.** Cost, latency and partial-credit score are reported but are
  not part of the verdict. There is no multi-objective view such as "better by 10 pp at 3× the cost". A
  reviewer has to weigh those numbers manually.
- **Tasks are treated as exchangeable.** The suite is the population. The verdict says nothing about
  tasks unlike the ones in it.
- **The LLM judge is itself a model.** One sample task uses it. It is pinned (`JUDGE_MODEL`, temperature
  0) and backed by deterministic checks, but it has not been calibrated against human labels, and
  changing the judge model can move scores. Next step: a labelled calibration set, and reporting
  judge–human agreement.
- **Seeded memory, not learned memory.** Memory is pre-written per run, which measures *use* of memory.
  Whether Hermes *writes* useful memories across sessions would need multi-turn or multi-session tasks,
  which the task schema does not support yet (one prompt per task).
- **No sequential testing.** Verdicts shown while an experiment is still running are provisional.
  Stopping early when a result "looks significant" inflates false positives. Decide on the design (tasks
  × repeats) up front, using the cost estimate.

## Isolation and security
- **Agents share one container.** Each run has its own `HERMES_HOME` and workspace directory, but
  concurrent runs share the container's filesystem, network and process space. A malicious or confused
  agent could read another run's workspace or reach the internet. Next step: Hermes' Docker or Modal
  terminal backends, or one container per run.
- **No network egress control.** Tasks that should be offline are not enforced as offline.
- **Approvals are bypassed** (`HERMES_YOLO_MODE`) because runs are headless.
- **`command` graders run suite-provided shell commands.** Suite authors are trusted.
- **No authentication or authorization** on the API or UI. It is meant for a trusted network or local
  use; put it behind SSO before exposing it.

## Hermes integration
- **The driver uses Hermes internals** (`run_agent.AIAgent`, `build_preloaded_skills_prompt`). The Hermes
  commit is pinned. Upgrading may require driver changes, and should be evaluated as an experiment in
  its own right.
- **Only the OpenRouter provider is wired up** (plus `mock`). Other Hermes providers need an enum value
  and an environment pass-through.
- **Toolsets that need extra credentials or binaries** (web search, browser, image generation) are not
  configured in the image. The sample configs use `file`, `terminal`, `skills` and `memory`.
- **Tool outputs in the trace are capped** at 8 KB each, and transcript messages at 20 KB each.

## Cost accounting
- Cost is **tokens × OpenRouter list price**. Cache-read discounts and provider routing differences are
  ignored, so reported costs are an upper bound. If OpenRouter's price list cannot be fetched, cost is
  shown as unknown.
- Pre-run estimates use the platform's measured average tokens per run for that model, or a default of
  40k in / 1.5k out until 5 runs exist.

## Operations and scale
- **One process runs API and workers.** It scales horizontally (`RUNNER_ENABLED`), but there is no
  per-experiment fair-share scheduling. Experiments are served FIFO by creation time.
- **No per-provider rate-limit awareness.** Concurrency is a global number, and 429s are handled by
  retry with backoff.
- **List views compute analysis on read.** That is fine for hundreds of experiments; beyond that, cache
  the summaries.
- **Run events and transcripts are stored in Postgres as JSONB,** roughly 20–200 KB per run. There is no
  retention policy yet.
- **No UI for authoring tasks.** Tasks are YAML in git, by design, so they get review and history. The
  UI is read-only for suites.
