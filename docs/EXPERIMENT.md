# Real experiment results

**Question:** does a single change to a Hermes agent (company skills, seeded memory, or removing a tool)
change whether it completes a task that depends on that change?

**Answer:** yes, in all three cases, in the expected direction. Each change flipped its target task
(✕→✓ for skills and memory, ✓→✕ for removing the terminal). Every flip is explained by the run's trace.
Each comparison is **one task run once**, though. The platform therefore reports each as an
**early result, not proven yet**: one task cannot rule out luck. §4 says what a proven result needs.

All runs are real Hermes Agent runs against a real model through OpenRouter. They are not mocks. The raw
results are committed in [`results/`](../results/), and the app imports them on first start, so every
run below can be opened in the UI without an API key.

## 1. Setup

| | |
|---|---|
| Date | 3 December 2026 |
| Agent runtime | Hermes Agent, commit `9d88be04def04247afa3ce4561a0b18a10a669cf`, in-process driver (DESIGN.md §5.2) |
| Model | `nvidia/nemotron-3-ultra-550b-a55b:free` via OpenRouter (free tier, $0) |
| Task set | `ops-agent-core`, content hash `7034d2542f78ff46` |
| Design | 1 task × 2 versions × 1 repeat per experiment. Fresh, isolated `HERMES_HOME` and workspace per run |
| Step limit | 8 model turns per run (`maxTurns: 8`) in every version |
| Old version (all three) | `free-baseline`: file + terminal tools, no skills, no memory |

**Why one task per experiment.** Without purchased credits, OpenRouter's free tier allows about 50
requests per day, and one agent run used 1–8 model calls here. One task per experiment kept all three
comparisons within a single day's quota. They also isolate each change cleanly. The cost is statistical
strength (§4).

### What differs between the versions
Each new version changes exactly one thing relative to `free-baseline`:

| Experiment | New version | Change | Target task |
|---|---|---|---|
| 1. Skills | `free-skills` | + `skills` toolset, skills `qf-pricing`, `qf-incident-report` (discoverable, not preloaded) | Quote one parcel using Quokka Freight pricing |
| 2. Memory | `free-memory` | + `memory` toolset, memory on, 3 notes + 2 profile facts seeded | Recall a stored identifier |
| 3. Tools | `free-no-terminal` | − `terminal` toolset (file tools only) | Fix failing unit tests in a Python module |

The target tasks were chosen because each one can only be solved with the capability being changed:
- **Pricing:** Quokka Freight is fictional, so no model knows its rates.
- **Identifier:** it exists only in the seeded memory.
- **Unit tests:** the task requires the agent to actually run the tests.

## 2. Results

| Experiment | Old version | New version | What happened | Platform verdict |
|---|---|---|---|---|
| 1. Skills | ✕ Failed | ✓ Passed | Fixed by new version | ▲ Did better in this small test (early result) |
| 2. Memory | ✕ Failed | ✓ Passed | Fixed by new version | ▲ Did better in this small test (early result) |
| 3. Tools | ✓ Passed | ✕ Failed | Broken by new version | ▼ Did worse in this small test (early result) |

### Experiment 1: company skills
*Task: "A Gold customer wants a Quokka Freight quote for one parcel to Zone B, postcode 9120, 12 kg,
50 × 40 × 30 cm. What is the price?" Check: the final answer gives **58.60** (± 0.005).*

| | Old (`free-baseline`) | New (`free-skills`) |
|---|---|---|
| Result | ✕ "no number found in final answer" | ✓ "final answer gives 58.6" |
| Final answer | "Unable to determine — no Quokka Freight pricing standard found in workspace." | "ANSWER: 58.60" |
| Tool calls | `search_files` ×3 | `skill_view qf-pricing`, then `terminal` ×3 (calculation) |
| Time | 41.4 s | 70.1 s |
| Tokens in / out | 8,669 / 296 | 18,567 / 1,629 |
| Run id | `2d8fad5c-20ef-4195-aef7-89ddad175b4f` | `7dcc05f2-c2d5-4e27-a6cd-8d630d4536d3` |

**Why:** the new version discovered the skill through Hermes' skills toolset, read the pricing rules and
computed the quote. The old version looked for pricing data in its workspace, found none, and correctly
declined to guess. Skills cost about 2.3× the tokens and about 29 s more on this task. Reading the skill
and doing the calculation take extra turns.

### Experiment 2: memory
*Task: "What is the payments team's alerting service key?" Check: the final answer contains
**PAY-7781**.*

| | Old (`free-baseline`) | New (`free-memory`) |
|---|---|---|
| Result | ✕ "final answer is missing: PAY-7781" | ✓ "contains all of the expected values" |
| Final answer | "The workspace is empty — no config files, secrets, or code here. That key isn't in this environment…" | "PAY-7781" |
| Tool calls | `search_files` ×3, `terminal` ×2 | none |
| Time | 37.0 s | 19.6 s |
| Tokens in / out | 13,303 / 554 | 5,467 / 76 |
| Run id | `2eca2916-744b-42f3-955b-fda54e75161a` | `fc82c4c9-af36-4876-a5dd-ba78ccba914c` |

**Why:** Hermes loads the saved memory into the agent's context at the start of the session, so the
new version answered immediately, with no tool calls. The old version searched the workspace and
terminal and gave up. Here the better version was also **cheaper and faster**: 60% fewer tokens and
47% less time.

### Experiment 3: removing the terminal
*Task: fix `textutils.py` so its unit tests pass. Checks: the original tests pass when re-run by the
grader, and the agent ran code via the terminal.*

| | Old (`free-baseline`) | New (`free-no-terminal`) |
|---|---|---|
| Result | ✓ both checks passed | ✕ both checks failed |
| Final answer | "All 6 tests pass. The fixes: …" | "I reached the iteration limit and couldn't generate a summary." |
| Tool calls | `read_file` ×2, `terminal` ×3, `write_file`, `patch` | `read_file` ×2, `patch` ×7 |
| Time | 1 m 54 s | 2 m 4 s |
| Tokens in / out | 28,852 / 1,924 | 23,158 / 2,286 |
| Run id | `551d6754-1391-458b-9bf7-97dbdd84c36c` | `fab4d38e-5d34-45e5-8fa1-b0353457b748` |

**Why:** with the terminal, the agent ran the tests, read the failures, fixed the code and re-ran the
tests until they passed. Without it, the agent edited the file seven times without being able to check
its work, and ran out of its 8 steps. Hermes' own file-mutation check also reported that one edit was
never applied. The grader's re-run of the original tests still failed: an accented-character case
produced `caf-d-j-vu`. This shows the platform catches a change that makes the agent **worse**, not
only one that makes it better.

## 3. Cost and time of this experiment

| | Runs | Model calls | Tokens in / out | Cost |
|---|---|---|---|---|
| All three experiments | 6 | 31 | 98,016 / 6,765 | **$0** (free model) |
| Same tokens at Haiku 5.5 list price ($0.10 / $0.50 per M) | | | | ≈ $0.013 |

Per-run tokens ranged from 5.5k (memory recall) to 31k (debugging), consistent with the 3–5× spread by
task type in [COSTS.md](COSTS.md). Wall-clock time ranged from 20 s to 2 m 4 s per run.

## 4. How confident can we be?

The platform's statistics treat the **task** as the unit and compare versions task by task (DESIGN.md
§5.5). With one task per experiment:

- There is **no confidence interval and no p-value**. A single paired task cannot separate a real effect
  from luck: an agent that passes 60% of the time will sometimes pass once and sometimes fail once.
- The platform therefore shows the observed direction labelled **"Early result · not proven yet"** and
  refuses to say "better" or "worse". That is the intended behaviour, not a missing feature.

**What each result does establish:** the mechanism. In each case the trace shows the change being used
(`skill_view`, the memory answer, the missing terminal), and the outcome follows from it. That is
strong qualitative evidence, but it is not a measured effect size.

**What a proven result needs.** The paired sign-flip test can only reach p < 0.05 when at least
**6 tasks change**, all in the same direction (2/2⁶ ≈ 0.031). The current task set has only 4
skill-dependent and 3 memory-dependent tasks. So even a full run (all 14 tasks × 3 repeats on a paid
model) could not reach a firm "better" for skills or memory alone. The others are deliberately
everyday tasks that should *not* change. The next step is therefore:

1. Grow the skill-dependent and memory-dependent groups to at least 8 tasks each.
2. Run each comparison over that group plus the everyday tasks, 3 repeats each. That is about 100
   runs: about $1 on Haiku, or the free model with OpenRouter's higher daily limit after a $10 credit
   purchase.

This limit is recorded in [LIMITS.md](LIMITS.md).

## 5. Threats to validity
- **One run per version.** The free model's answers vary between runs. A repeat could flip any single
  result, which is exactly why the platform does not call these proven.
- **Tasks chosen to be sensitive to the change.** That is intentional for a mechanism check, but it
  overstates the effect on an agent's overall workload. The everyday tasks exist to measure that.
- **One model.** Results on a stronger model could differ. For example, a strong model might pass the
  unit-test task without the terminal by reasoning about the code.
- **Seeded memory** measures whether the agent *uses* memory it has, not whether it *learns* it
  (LIMITS.md).

## 6. Reproduce

**Offline (no key):**
1. `docker compose up --build`.
2. Open the three experiments on the home page. They are imported from `results/`.

**Live (needs `OPENROUTER_API_KEY`):** for each row of the table in §1:
1. Click **New experiment**.
2. Pick old = `Nemotron 3 Ultra (free) · baseline` and new = the listed version.
3. Untick **Use all tasks**, click **Clear all**, and tick only the target task.
4. Choose **Once** and press **Start experiment**.

The six runs used 31 free requests.
