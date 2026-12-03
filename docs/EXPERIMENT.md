# A real experiment: does one change make the agent better?

> **Quick summary**
> - We made **three single changes** to a Hermes agent and tested each one on a task that depends on it:
>   - **added company skills:** the agent went from ✕ to ✓;
>   - **added memory:** the agent went from ✕ to ✓;
>   - **took away the terminal:** the agent went from ✓ to ✕.
> - In every case, the recorded steps show **why**: the agent opened the skill, answered from memory, or
>   couldn't test its code.
> - Each comparison used **one task, run once**. So the platform correctly calls each one an **early
>   result, not proven yet**: one task can't rule out luck. §4 explains what proof would need.
> - These were real Hermes runs on a real AI model (free tier, $0), not simulations. The raw results are
>   in [`results/`](../results/) and load into the app automatically, so anyone can open every run.

## 1. What we tested

Every experiment compared the **old version** (`free-baseline`: can read and write files and run
commands; no skills, no memory) with a **new version that changes exactly one thing**:

| Experiment | New version | The one change | The task we used |
|---|---|---|---|
| 1. Skills | `free-skills` | Gets Quokka Freight's two instruction manuals: pricing and incident reports. The agent has to find and open them itself | Quote one parcel using Quokka Freight pricing |
| 2. Memory | `free-memory` | Starts with 5 facts about the user in its memory | Recall a stored identifier |
| 3. Tools | `free-no-terminal` | Can no longer run commands (files only) | Fix failing unit tests in a Python module |

**Why these tasks:** each one can only be solved with the thing being changed.
- Quokka Freight is a **made-up company**, so no AI model knows its prices.
- The key exists **only in the memory**.
- The unit-test task requires the agent to **actually run the tests**.

**The setup:**

| | |
|---|---|
| Date | 3 December 2026 |
| Agent engine | Hermes Agent, pinned version `9d88be04def0…` |
| AI model | `nvidia/nemotron-3-ultra-550b-a55b:free` through OpenRouter (free, $0) |
| Task set | `ops-agent-core` (fingerprint `7034d2542f78ff46`) |
| Size | 1 task × 2 versions × 1 run per experiment. Every run in its own fresh, separate folder |
| Step limit | 8 steps per run, the same for every version |

**Why only one task each:** a free OpenRouter account allows about 50 requests a day, and one run used
1–8 requests. One task per experiment kept all three inside one day, and kept each test about a single
change. The downside is that one task can't prove anything statistically (§4).

## 2. Results

| Experiment | Old version | New version | What happened | What the app says |
|---|---|---|---|---|
| 1. Skills | ✕ Failed | ✓ Passed | Fixed by new version | ▲ Did better in this small test · *Early result* |
| 2. Memory | ✕ Failed | ✓ Passed | Fixed by new version | ▲ Did better in this small test · *Early result* |
| 3. Tools | ✓ Passed | ✕ Failed | Broken by new version | ▼ Did worse in this small test · *Early result* |

### Experiment 1: adding company skills

*The task: "A Gold customer wants a Quokka Freight quote for one parcel to Zone B, postcode 9120, 12 kg,
50 × 40 × 30 cm. What is the price?" The check: the answer must say **58.60**.*

| | Old version | New version (+ skills) |
|---|---|---|
| Result | ✕ "no number found in final answer" | ✓ "final answer gives 58.6" |
| Its answer | "Unable to determine — no Quokka Freight pricing standard found in workspace." | "ANSWER: 58.60" |
| What it did | Searched the files 3 times | Opened the pricing manual (`skill_view qf-pricing`), then did the maths with 3 commands |
| Time | 41 s | 70 s |
| Tokens in / out | 8,669 / 296 | 18,567 / 1,629 |
| Run ID | `2d8fad5c-20ef-4195-aef7-89ddad175b4f` | `7dcc05f2-c2d5-4e27-a6cd-8d630d4536d3` |

**Why:** the new version found the pricing manual through Hermes' skills tool, read the rules and
calculated the price. The old version looked for pricing information, found none, and sensibly refused
to guess. Getting it right cost about 2.3× the tokens and 29 more seconds.

### Experiment 2: adding memory

*The task: "What is the payments team's alerting service key?" The check: the answer must contain
**PAY-7781**.*

| | Old version | New version (+ memory) |
|---|---|---|
| Result | ✕ "final answer is missing: PAY-7781" | ✓ "contains all of the expected values" |
| Its answer | "The workspace is empty — no config files, secrets, or code here. That key isn't in this environment…" | "PAY-7781" |
| What it did | Searched files 3 times, ran 2 commands | Nothing: it answered straight away |
| Time | 37 s | 20 s |
| Tokens in / out | 13,303 / 554 | 5,467 / 76 |
| Run ID | `2eca2916-744b-42f3-955b-fda54e75161a` | `fc82c4c9-af36-4876-a5dd-ba78ccba914c` |

**Why:** Hermes gives the agent its saved memory at the start of the conversation, so the new version
already knew the answer. The old version searched and gave up. Here the better version was also
**cheaper and faster**: 60% fewer tokens and about half the time.

### Experiment 3: taking away the terminal

*The task: fix the code in `textutils.py` so its unit tests pass. The checks: the original tests must
pass when we re-run them, and the agent must have run code in the terminal.*

| | Old version | New version (no terminal) |
|---|---|---|
| Result | ✓ both checks passed | ✕ both checks failed |
| Its answer | "All 6 tests pass. The fixes: …" | "I reached the iteration limit and couldn't generate a summary." |
| What it did | Read 2 files, ran the tests, fixed the code, re-ran the tests (3 commands in total) | Read 2 files, then made 7 edits without being able to test them |
| Time | 1 min 54 s | 2 min 4 s |
| Tokens in / out | 28,852 / 1,924 | 23,158 / 2,286 |
| Run ID | `551d6754-1391-458b-9bf7-97dbdd84c36c` | `fab4d38e-5d34-45e5-8fa1-b0353457b748` |

**Why:** with the terminal, the agent could run the tests, see what failed, fix it and check again.
Without it, the agent kept editing blind and used up its 8 steps. Hermes itself even reported that one
of the edits never applied. When we re-ran the tests, they still failed: an accented word came out as
`caf-d-j-vu`. This shows the platform also catches a change that makes the agent **worse**, not only one
that makes it better.

## 3. What it cost

| | Runs | Calls to the model | Tokens in / out | Cost |
|---|---|---|---|---|
| All three experiments | 6 | 31 | 98,016 / 6,765 | **$0** (free model) |
| The same tokens at Haiku 5.5 prices ($0.10 / $0.50 per million) | | | | about $0.013 |

Runs used between 5,500 tokens (recalling a fact) and 31,000 (fixing code), and took between 20 seconds
and 2 minutes 4 seconds. [COSTS.md](COSTS.md) has the full breakdown.

## 4. How sure can we be?

**What these results do show: how each change works.** In every run, the recorded steps show the
change being used (the skill opened, the memory answer, the missing terminal), and the result follows
from it. That is strong evidence of *how* each change works.

**What they don't show: that it would work again, or how much it helps in general.**
- An AI agent's answers vary. An agent that passes 60% of the time will sometimes pass once and
  sometimes fail once.
- With a single task, there's no way to tell a real improvement from a lucky run.
- That's why the app shows the direction ("did better in this small test") with the label *Early result ·
  not proven yet*, and refuses to say "better" or "worse". This is the platform working as intended.

**What would make it proof:**
- The platform only says "better" when a pattern this one-sided would happen by luck less than 1 time
  in 20. That needs at least **6 tasks that change**, all the same way (luck explains that only about 1
  time in 32).
- The sample task set has only **4 tasks that need skills** and **3 that need memory**. So even the full
  task set, repeated 3 times on a paid model, couldn't prove the skills or memory effect on its own. The
  other tasks are everyday work that *shouldn't* change.
- **Next step:**
  1. Grow the skills and memory groups to at least 8 tasks each.
  2. Run each comparison on that group plus the everyday tasks, 3 times each. That's about 100 runs:
     about $1 on Haiku, or free on the free model after buying $10 of OpenRouter credit (which raises the
     daily limit).

  This is also listed in [LIMITS.md](LIMITS.md).

## 5. What could make these results misleading
- **Each version ran once.** A second run could come out differently. That's exactly why the app doesn't
  call these proven.
- **The tasks were picked to depend on each change.** That's right for showing how a change works, but
  it makes the effect look bigger than it would be across an agent's everyday work. The everyday tasks
  in the set exist to measure that.
- **One AI model.** A stronger model might, for example, fix the code without running the tests.
- **Memory was pre-filled.** This tests whether the agent *uses* what it knows, not whether it *learns*
  it (see [LIMITS.md](LIMITS.md)).

## 6. Try it yourself

**Without a key:**
1. Run `docker compose up --build` and open http://localhost:3000.
2. The three experiments are on the home page. Click one, then click any ✓ or ✕ to see that run step by
   step.

**With a key:** for each row in the table in §1:
1. Click **New experiment**.
2. Choose the old version `Nemotron 3 Ultra (free) · baseline` and the listed new version.
3. Untick **Use all tasks**, click **Clear all**, and tick only the listed task.
4. Choose **Once** and press **Start experiment**.

All six runs together used 31 free requests.
