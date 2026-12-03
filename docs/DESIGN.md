# Design: how the Agent Evals Platform works, and why it is built this way

> **Quick summary**
> - **The question:** "I changed my AI agent. Is the new version really better than the old one, and how sure are we?"
> - **How we answer it:** give the old and the new version the **same tasks**, check every answer automatically,
>   compare them **task by task**, and only say "better" when the gap is very unlikely to be luck.
> - **Hermes** is the engine that runs the agent. **This platform** is everything around it: it sets up each run,
>   records what the agent did, marks the answer, and compares the versions.
> - It is one app (NestJS backend + Vue screens) plus a Postgres database, started with one command:
>   `docker compose up`.

**Contents:** 1. The problem · 2. Words we use · 3. The big picture · 4. What happens in one run ·
5. What we store · 6. Key decisions and why · 7. Speed, scale and cost · 8. What happens when things go
wrong · 9. Security · 10. Monitoring · 11. Testing · 12. Adding new things · 13. What we would do next

Related: [LIMITS.md](LIMITS.md) (current limits and what's next), [COSTS.md](COSTS.md) (what it costs),
[EXPERIMENT.md](EXPERIMENT.md) (a real result), [README](../README.md) (how to run it).

---

## 1. The problem

When you change an AI agent, for example by giving it a new skill, the obvious test is: try it on a few
questions and see if it does better. That can easily mislead you, for three reasons:

1. **AI answers vary.** The same agent on the same question can pass once and fail the next time. One
   good answer may just be luck.
2. **The choice of questions matters.** Pick a few questions that happen to suit the change, and any
   change looks good.
3. **Outages look like failures.** If the AI service is busy or down during one version's runs, that
   version looks worse even though nothing is wrong with it.

Everything in this design exists to deal with one of these three problems, and to let you click on any
number and see the exact run behind it.

### What the assignment asked for, and where it is

| The assignment asked to… | How we do it | Where |
|---|---|---|
| Define tasks and how each is scored | Tasks are small text files (YAML) with a question, any files the agent needs, and automatic checks | `suites/`, Tasks screen |
| Define agent versions (model, skills, memory, tools) | A version is a small text file, or made in the app | `configs/`, Agent versions screen |
| Run the tasks under each version | Each run happens in its own clean, separate folder, and the work is queued safely | `apps/api/src/runner/`, `runtime/hermes_driver.py` |
| Say which version is better and how sure we are | Task-by-task comparison with a "how likely is this luck" check, shown in plain words | Results screen, `apps/api/src/analysis/` |
| Show why a single run passed or failed | Every check's reason, every step the agent took, the files it wrote | Run screen |
| Run locally with one command | `docker compose up --build` | `docker-compose.yml` |
| Include a sample task set | 14 tasks for a made-up delivery company, Quokka Freight | `suites/ops-agent-core/` |

**Not in scope for this version:** user accounts and logins, writing tasks inside the app (tasks live in
git so changes get reviewed), testing live production traffic, and memory that builds up across runs
(see §6.4).

## 2. Words we use

| Word | Meaning | Example |
|---|---|---|
| **Task** | One job for the agent, plus how to check the answer | "Quote this parcel's price" — check: the answer says 58.60 |
| **Check** (grader) | One automatic test of an answer | "Does the answer contain 58.60?" |
| **Version** (config) | One way of setting up the agent: which AI model, tools, skills and memory | "Nemotron + company skills" |
| **Old / new version** (baseline / candidate) | What you have today vs the same agent with your change | |
| **Run** | One version doing one task once | |
| **Experiment** | Old vs new version on the same tasks | |
| **Skill** | An instruction manual the agent can open | `qf-pricing`: how Quokka Freight prices parcels |
| **Memory** | Facts the agent already knows about the user | "The payments service key is PAY-7781" |
| **Tool** (toolset) | Something the agent can do besides talk | run commands (terminal), read/write files |
| **Hermes** | The open-source agent engine that runs the agent: it calls the AI model, uses tools, reads skills and memory | |
| **OpenRouter** | One service that gives access to many AI models with one key | |

## 3. The big picture

### Who does what

Four players. **You** ask the question, the **platform** runs the experiment, **Hermes** does each task,
and the **AI model** does the thinking for Hermes.

```mermaid
flowchart LR
  U(["👤 <b>You</b><br/>'Is my new version<br/>better than the old one?'"])
  P["🏫 <b>Agent Evals platform</b><br/>sets up every run,<br/>marks every answer,<br/>compares old vs new"]
  H["⚙️ <b>Hermes agent</b><br/>does the task: thinks,<br/>uses tools, skills, memory"]
  AI(["☁️ <b>AI model</b><br/>via OpenRouter"])

  U -- "old + new version,<br/>tasks, Start" --> P
  P -- "one task at a time,<br/>fresh copy each run" --> H
  H -- "asks" --> AI
  AI -- "replies" --> H
  H -- "answer + every step" --> P
  P -- "better · worse ·<br/>not sure yet" --> U

  classDef you fill:#fff4e5,stroke:#f47230,color:#191919
  classDef plat fill:#e6f0fc,stroke:#1b64be,color:#191919
  classDef herm fill:#e7f7ea,stroke:#0aac23,color:#191919
  classDef ext fill:#f0f2f5,stroke:#8a919b,color:#191919
  class U you
  class P plat
  class H herm
  class AI ext
```

### System architecture

The same picture with the real parts. There are two containers (the app and the database), one
external service (OpenRouter), and files in git. The numbers follow one run from start to finish.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 340}}}%%
flowchart TB
  SPA["💻 <b>Web app</b> · Vue 3 + TypeScript<br/>Experiments · New experiment · Results · Run · Tasks · Versions"]

  subgraph APP["🐳 app container · Node 22 + Python 3.14"]
    direction TB
    API["⚙️ <b>Backend API</b> · NestJS<br/>Catalog: load + validate files<br/>Experiments: budget · freeze versions · plan runs<br/>Analysis: paired stats → verdict<br/>Metrics + health"]
    RUN["🔁 <b>Runner</b> · worker pool, 4 at a time<br/>claim next run · build a clean sandbox<br/>retry service errors · score the answer"]
    HER["🤖 <b>Hermes Agent</b> · pinned version<br/>hermes_driver.py → AIAgent<br/>tools · skills · memory · fresh home per run"]
  end

  PG[("🗄️ <b>PostgreSQL 17</b> · db container<br/>runs table = job queue<br/>answers · steps · check results")]
  FILES[["📁 <b>Git repo</b><br/>suites/ · configs/ · skills/ · results/"]]
  OR(["☁️ <b>OpenRouter</b><br/>AI models + price list"])

  SPA -- "1 · REST /api" --> API
  FILES -. "loaded on start" .-> API
  API <-- "2 · write the to-do list<br/>7 · read results → verdict" --> PG
  PG <-- "3 · claim next run (SKIP LOCKED)<br/>6 · save answer, steps, checks" --> RUN
  RUN -- "4 · task in (JSON) · steps out (JSONL)" --> HER
  HER <-- "5 · model calls (HTTPS)" --> OR

  classDef ui fill:#fff4e5,stroke:#f47230,color:#191919
  classDef api fill:#e6f0fc,stroke:#1b64be,color:#191919
  classDef herm fill:#e7f7ea,stroke:#0aac23,color:#191919
  classDef data fill:#fdf3d8,stroke:#b8860b,color:#191919
  classDef ext fill:#f0f2f5,stroke:#8a919b,color:#191919
  class SPA ui
  class API,RUN api
  class HER herm
  class PG,FILES data
  class OR ext
  style APP fill:#f7faff,stroke:#1b64be,stroke-dasharray: 4 3
```

| Step | What travels | Between |
|---|---|---|
| 1 | You start an experiment or open results (REST calls) | Web app → Backend API |
| 2 | The planned runs are written as rows: this is the to-do list (job queue) | Backend API → PostgreSQL |
| 3 | A worker claims the next run. A database lock (`SKIP LOCKED`) stops two workers taking the same one | PostgreSQL → Runner |
| 4 | The task goes in as JSON; every step the agent takes comes back as one JSON line (JSONL) | Runner ↔ Hermes, in a fresh sandbox |
| 5 | Hermes asks the AI model and gets replies, as many times as the task needs | Hermes ↔ OpenRouter |
| 6 | The answer, every step and every check result are saved | Runner → PostgreSQL |
| 7 | Results are read back, compared, and turned into the verdict you see | PostgreSQL → Backend API → Web app |

**Colours:** orange = what you use · blue = this platform · green = Hermes · yellow = stored data ·
grey = outside service. The dashed box is the app container: everything inside it ships as one Docker
image.

### The parts, and where their code lives

| Part | What it does | Code |
|---|---|---|
| Shared rules | One definition of what a valid task, check and version look like, used by both backend and screens | `packages/shared/src/` |
| Catalog | Reads tasks, versions and skills from their files and checks they are valid | `apps/api/src/catalog/` |
| Experiments | Estimates the cost, refuses experiments over budget, freezes a copy of the versions and tasks, makes the to-do list | `apps/api/src/experiments/` |
| Runner | The workers that take runs from the list and carry them out | `apps/api/src/runner/` |
| Hermes driver | A small Python program that starts Hermes for one run and reports every step | `runtime/hermes_driver.py` |
| Checks | 11 kinds of automatic answer checks | `apps/api/src/scoring/` |
| Analysis | The maths that compares versions and decides "better / worse / not sure" | `apps/api/src/analysis/` |
| Prices | Looks up each model's price to work out cost | `apps/api/src/pricing/` |
| Screens | Experiments, New experiment, Results, Run, Tasks, Agent versions | `apps/web/src/` |

**How it is deployed:** one app container plus a database. The same app serves the screens, answers
API calls and runs the workers. To handle more runs at once, start more copies of the app with only the
workers switched on (`RUNNER_ENABLED`). The copies share nothing except the database.

## 4. What happens in one run

```mermaid
flowchart TB
  S1["<b>1. You start an experiment</b><br/>choose the old version, the new version and the tasks<br/><i>Screens · Vue</i>"]
  S2["<b>2. The platform plans it</b><br/>checks the budget, freezes both versions,<br/>writes a to-do list: every task × version × repeat<br/><i>Backend · NestJS, saved in Postgres</i>"]
  S3["<b>3. A worker picks the next run</b><br/>builds a fresh, empty folder with only this<br/>version's skills, memory and the task's files"]
  subgraph HB["<b>4. Hermes runs the agent</b>"]
    direction LR
    KIT["🔧 tools<br/>📘 skills<br/>🧠 memory"]
    LOOP["think → use a tool →<br/>look at the result → repeat"]
    AI(["☁️ AI model<br/>via OpenRouter"])
    KIT --- LOOP <--> AI
  end
  S5["<b>5. Automatic checks mark the answer</b><br/>✓ or ✕, with the reason (e.g. 'answer gives 58.60').<br/>Steps 3–5 repeat until the to-do list is empty."]
  S6["<b>6. Compare old vs new, task by task</b><br/>is the gap bigger than luck could explain?"]
  S7(["<b>7. You see the answer</b><br/>'The new version is better' · 'worse' · 'not sure yet'<br/>and can open any run to see why"])

  S1 --> S2 --> S3 --> HB --> S5 --> S6 --> S7

  classDef you fill:#fff4e5,stroke:#f47230,color:#191919
  classDef plat fill:#e6f0fc,stroke:#1b64be,color:#191919
  classDef herm fill:#e7f7ea,stroke:#0aac23,color:#191919
  classDef ext fill:#f0f2f5,stroke:#8a919b,color:#191919
  class S1,S7 you
  class S2,S3,S5,S6 plat
  class LOOP,KIT herm
  class AI ext
  style HB fill:#f4fbf5,stroke:#0aac23
```

In more detail, using the example *"Quote this parcel's price"* under the version *"+ company skills"*:

1. **Plan.** When you press Start, the platform checks the estimated cost against your budget, freezes a
   copy of both versions and all tasks, and writes the to-do list. The order is mixed up on purpose
   (§6.7).
2. **Pick up.** A worker takes the next run from the list and marks it "running". It holds a time-limited
   claim on it (90 s, renewed every 30 s), so if the worker crashes, the run goes back on the list.
3. **Prepare a clean folder.** The worker creates a new folder for this run only:
   - a Hermes home holding the version's settings, **only** its skills (here: the pricing manual) and, if
     memory is on, its memory files;
   - a workspace holding the task's files. The agent works here.
4. **Run Hermes.** The driver starts Hermes with the question. Hermes talks to the AI model and uses
   tools until it has an answer. Every step (each message, each tool used and its result) is sent back
   and saved every 2 seconds, so you can watch a run live. A hard time limit stops runaway runs.
5. **Was it the agent or the service?** If the AI service failed (busy, down, bad key), that is not the
   agent's fault. The run is retried later (after 10 s, 20 s, 40 s…, up to 3 attempts) and never counted
   against the agent (§6.6).
6. **Check the answer.** Each check runs and records pass or fail plus a one-line reason, e.g. *"final
   answer gives 58.6 (expected 58.6)"*.
7. **Save and clean up.** The answer, the steps, the files the agent wrote, the tokens used and the cost
   are saved, then the folder is deleted. When the last run finishes, the experiment is complete.

## 5. What we store

| Table | What it holds |
|---|---|
| `suites`, `tasks` | The task sets and tasks, copied from their files |
| `agent_configs` | The agent versions (from files or made in the app) |
| `experiments` | Each experiment: name, task set, how many repeats, status |
| `experiment_arms` | The versions in each experiment, **frozen** at the start so later edits can't change old results |
| `runs` | One row per run: status, answer, tokens, cost, files. **This table is also the to-do list** (§6.3) |
| `run_events` | Every step of every run (the trace) |
| `grader_results` | Every check's result and reason |

The comparison numbers are worked out fresh each time you open a page, not stored. So a fix to the maths
applies to every past experiment too.

## 6. Key decisions, and why

For each decision: what we chose, why, what else we considered, and what it costs us.

### 6.1 One app, not many small services
- **Chosen:** the screens, API and workers are one app, split into clear modules inside.
- **Why:** it has to start with one command on a laptop, and one person builds and runs it. One app
  means one log, one deploy, and nothing to keep in sync between services.
- **Considered:** separate services connected by a message system (more moving parts, no benefit at this
  size); serverless functions (bad fit for runs lasting minutes that need a local folder and Python).
- **Trade-off:** workers and API share the same machine. When needed, start extra worker-only copies.

### 6.2 Run Hermes directly, not through its command-line tool
- **Chosen:** a small Python program (`hermes_driver.py`, about 175 lines) that starts Hermes' agent
  directly for one conversation.
- **Why:** we first used Hermes' normal command-line tool and measured it. Each run started a background
  service that:
  - took **22–26 seconds** just to start;
  - kept running after the run ended;
  - refused to run as the admin user;
  - copied 44 built-in skills into the agent's home.

  Every run needs a fresh, separate home, so we would pay that every time. Our driver starts in **about
  4 seconds** with nothing left running. It also gives us the agent's full conversation, which the
  command-line tool does not, and which we show on the Run screen.
- **Considered:** the command-line tool (too slow, see above); one shared background service for all runs
  (fast, but runs would share skills and memory, so the comparison would be unfair); writing our own
  agent loop (then we would no longer be testing Hermes).
- **Trade-off:** the driver uses parts of Hermes that aren't a public API. We pinned the exact Hermes
  version and kept the driver small and in one file.

### 6.3 The database is the to-do list
- **Chosen:** the `runs` table is the queue. Workers claim the next run with a database lock that stops
  two workers taking the same run (`FOR UPDATE SKIP LOCKED`).
- **Why:** we have hundreds of runs lasting seconds to minutes, not millions of tiny jobs. A table
  survives restarts, guarantees each run is taken once, and you can inspect it with plain SQL. There is
  also only one place where the truth lives.
- **Considered:** Redis or BullMQ (another service to run, two places to keep in sync); Temporal (great,
  but heavy for a one-command tool); cloud queues like SQS (don't run locally); an in-memory list (lost
  on restart).
- **Trade-off:** a table queue tops out at thousands of claims per second. That is far more than agent
  runs need.

### 6.4 Every run starts from a clean slate
- **Skills:** each run sees **only** the skills its version lists. Otherwise the "no skills" version
  would quietly have dozens of Hermes' built-in skills.
- **Memory:** memory is **pre-filled** from the version's settings, not built up across runs. If run 10
  could remember run 9, the runs would not be independent and the comparison would be unfair. This
  tests whether the agent *uses* what it knows, not whether it *learns* (see LIMITS.md).
- **No side effects:** Hermes features that write new memories or skills after a run are switched off,
  and stray instruction files are ignored.
- **Considered:** reusing one home and wiping it between runs. That is cheaper, but one missed wipe would
  silently spoil results.

### 6.5 How we decide "better": compare task by task, and rule out luck
- **The idea in plain words:** for each task, ask "did the new version do better, worse, or the same as
  the old one?" Then ask: if the change really did nothing, how often would we see a pattern this
  one-sided just by luck? Only if that is **less than 1 in 20** do we say "better" or "worse".
- **Example:** if the new version wins on 3 tasks and ties on 3, a pure-luck pattern like that happens
  about 1 time in 4, so the answer is *"No clear winner yet"*. If it wins on 6 tasks and loses none, luck
  explains that only about 1 time in 32, so the answer is *"The new version is better"*.
- **The rules:**
  - Repeats of the same task are averaged first. Running one task 3 times is not 3 separate pieces of
    evidence.
  - "Better" or "Worse" needs: the luck check below 1 in 20 (p < 0.05), the likely range of the
    improvement not including zero (95% confidence interval), and at least 5 tasks run by both versions.
  - Otherwise the answer is *"No clear winner yet"*, plus the smallest improvement this experiment
    could have spotted.
  - **With fewer than 5 tasks**, the app still says what happened ("did better in this small test") but
    labels it *Early result · not proven yet*.
- **For statisticians:** paired sign-flip permutation test on per-task differences (exact up to 16
  tasks, 20,000 random flips above that); paired bootstrap 95% interval over tasks (4,000 resamples);
  Wilson intervals per version; Holm correction when several new versions are compared; minimum
  detectable effect ≈ 2.8·σ/√n. All random steps use a fixed seed, so the same data always gives the
  same answer.
- **Why not simpler maths:** treating 84 runs as 84 independent results overstates confidence, because
  repeats of a task are linked. A t-test assumes a bell curve, which win/lose/tie data doesn't follow.
- **A limit of the sample tasks:** to reach "less than 1 in 20", at least **6 tasks must change**. The
  sample set has only 4 skill tasks and 3 memory tasks, so it can show those effects but cannot prove them
  on its own (LIMITS.md, EXPERIMENT.md).

### 6.6 A service failure is not the agent's fault
Every run ends in one of three buckets:
- **Service problem, won't fix itself** (bad key, no credits, unknown model): stop, don't retry.
- **Service problem, may fix itself** (too busy, server error, connection lost, crash): retry later.
- **Agent result** (wrong answer, ran out of steps, too slow): this counts. Being too slow counts as a
  failure on purpose, because a slow agent is a real problem.

Service problems are **left out of the comparison** and shown separately with a "Try them again"
button. Without this, a busy spell during one version's runs would look like that version got worse.
We saw this work for real: an account with no credits got "insufficient credits" errors, which were
stopped, not retried and not counted.

### 6.7 Old and new runs are mixed in random order
Runs are shuffled so both versions run each task at about the same time. If the AI service gets slower
or changes during the experiment, both versions are affected equally. Running all old runs first and
then all new runs would blame any such drift on your change.

### 6.8 Tasks and versions are files, and results are frozen
- Tasks, versions and skills are text files in git, checked against the shared rules when the app starts
  or when you press Reload.
- An experiment freezes a copy of its versions and tasks. Editing a file later never changes an old
  result.
- **Considered:** keeping everything only in the app's database. It's friendlier at first, but tasks
  would lose review, history and diffs, which is what makes an evaluation trustworthy.

### 6.9 Fixed checks first, AI judge only when needed
- Most tasks are checked with fixed rules: an exact number, required words, values in a file, or hidden
  test programs the agent never sees. They give the same answer every time.
- An **AI judge** (another model that grades the answer against a checklist) is used for only one task,
  where quality is open-ended (writing an email). It is set to be as consistent as possible, its model is
  recorded, and hard rules are still checked by fixed checks next to it. If the judge itself fails, that
  is a service problem, never a score of 0.
- Every task has a known-good answer, and a test proves it passes while an empty answer fails.

### 6.10 Screens in plain language, answer first
- The Results screen leads with the answer ("The new version is better", "… is worse", "No clear winner
  yet", or for tiny tests "did better in this small test" + *Early result*). Then come:
  - a bar per version showing passed and failed;
  - *How sure are we?*, with the luck check in words ("could be luck about 1 in 4 times; we need less
    than 1 in 20");
  - *What should I do?*;
  - a task-by-task table ("Fixed by new version", "Broken by new version").

  The exact statistics are one click away under *Details for experts*.
- The Run screen reads like a story: result and why → what we asked → what it answered → how we checked
  it → every step it took.
- The New experiment screen asks four questions and lets you pick tasks with Select all / Clear all and
  one click per group.
- **Why:** the person deciding whether to ship a change is often not a statistician. A result they
  misread is worse than no result. The first version of this app was a table of statistics, and it was
  hard to read.
- All the wording rules live in one tested file, `apps/web/src/plain.ts`.

### 6.11 Everything in one Docker image
- **Chosen:** one image containing Node, Python and a pinned version of Hermes, plus the database.
- **Why:** it has to run with one command and give the same result on any machine. Installing Hermes the
  usual way (`pip install`) failed on a package conflict that Hermes' own lock file solves. And because
  agents run commands, they belong in a container, not on your laptop.

## 7. Speed, scale and cost

- **One run:** about 4 s to start plus the AI's thinking time. In the real experiment runs took 20 s to
  2 min 4 s (middle value about 56 s).
- **Many runs:** 4 runs at a time by default (`RUNNER_CONCURRENCY`). A full experiment of 84 runs (14
  tasks × 2 versions × 3 repeats) takes about 10–20 minutes. Add more worker copies to go faster, up to
  what the AI provider allows.
- **Cost controls:**
  - you see an estimate before starting;
  - experiments over the budget (`EXPERIMENT_BUDGET_USD`, default $10) are refused;
  - every run has a step limit and a time limit;
  - spending is tracked live.

  A full 84-run experiment costs about $0.20–$1 on small models and about $8–9 on the most powerful ones
  (details in [COSTS.md](COSTS.md)).

## 8. What happens when things go wrong

| What goes wrong | What the platform does |
|---|---|
| The AI service is busy, errors, or the connection drops | Retries later (up to 3 times); if it still fails, shows "could not run" and leaves it out of the result |
| Bad key, no credits, unknown model | Stops straight away, no retries, clear message, left out of the result |
| The agent loops or hangs | Step limit and time limit stop it; counts as an agent failure |
| A worker crashes or the app restarts | The run's claim expires after 90 s and it goes back on the list automatically |
| The app is being shut down | Runs in progress are put straight back on the list |
| The AI judge fails | Treated as a service problem, not a score of 0 |
| The experiment would cost more than the budget | Refused before anything runs |
| The database isn't ready when the app starts | The app retries 30 times, then exits and Docker restarts it |
| A task or version file has a mistake | Reload is refused with the file and the problem named, and nothing changes. At start-up, the app won't start until it's fixed |

## 9. Security
- **Agents only act inside the container**, never on your computer. The container is limited to 4 CPUs,
  4 GB of memory and 1,024 processes, cannot gain extra privileges, and runs as a normal (non-admin)
  user.
- **The agent only gets what it needs:** basic system settings, its own home folder and the AI key. It
  never sees the database password.
- **No one is there to approve actions**, so Hermes' approval prompts are switched off. The container is
  the safety net. For untrusted tasks, the next step is one container per run (LIMITS.md).
- **File paths in tasks are checked** so they can't reach outside their folders.
- **The AI key** lives in `.env`, which git ignores. It is never logged or shown; the app only shows
  whether a key is set.

## 10. Monitoring
- **Logs:** structured logs, including the run ID and attempt for each run.
- **Metrics** (`/api/metrics`, for tools like Prometheus): runs finished by result and model, retries,
  run times, tokens, cost and active agents.
- **Health** (`/api/health`): database, Hermes version, whether a key is set, and how busy the workers are.
  The app turns this into one light in the top bar: *Ready*, *No AI key* or *Not ready*.
- **Every run is kept in full** (steps, check reasons, files), which is the main tool for answering "why
  did this fail?".

## 11. Testing
- **Backend, 79 tests:**
  - the comparison maths, including "a flaky task must not look like a real win";
  - every kind of check;
  - reading Hermes' output and sorting failures;
  - preparing run folders and scheduling;
  - **a check of the sample tasks themselves:** every known-good answer passes and every empty answer
    fails.
- **Screens, 11 tests:** number formatting and every plain-language message.
- **End to end:** two offline "mock" versions run a full 84-run experiment through the real queue,
  folders, checks and maths without any key. Real Hermes runs were tested with a free model
  ([EXPERIMENT.md](EXPERIMENT.md)), and the saved results were tested to load into an empty database.

## 12. Adding new things
- **A new kind of check:** add its rules to the shared definitions, add how it works in `graders.ts`, add
  its plain description in `plain.ts`, and add a test.
- **A different agent engine:** write one class with a `run()` method. `mock.adapter.ts` shows the
  minimum.
- **A different AI provider:** add it to the provider list and pass its key through.
- **A new setting to compare** (e.g. the agent's instructions or creativity level): add it to the
  version's rules, pass it to the driver, and add it to the "What you changed" list.

## 13. What we would do next
In rough order:
1. **Stronger isolation:** a separate short-lived container per run, and control over which websites a
   task may reach.
2. **Stop early when the answer is clear**, using statistics designed for checking as you go, to save
   cost.
3. **Adapt to each provider's speed limits** instead of only retrying.
4. **More settings to compare:** the agent's instructions, creativity (temperature), thinking effort.
5. **Logins and roles**, then scheduled re-runs that alert you when a version gets worse.
6. **Faster lists** for very many experiments, and automatic clean-up of old run details.
