# Known limits

> **In short**
> - The platform gives honest answers, but **small experiments can't prove much**. The sample task set is
>   too small to *prove* that skills or memory help. It can only *show* it.
> - **Runs are separated by folder, not by container.** That's fine for trusted tasks and a local setup, but
>   not for running unknown code from strangers.
> - It is built for **one team on a trusted network**: there are no logins yet.
> - Each limit below says what it means in practice and what we would do next.

## 1. How much you can trust a result

**Small task sets can only spot big differences.**
- The sample set has 14 tasks. With that many, the platform can reliably notice a change of roughly
  20–30 percentage points in pass rate (for example 50% → 75%). A smaller real improvement will show as
  *"No clear winner yet"*.
- The Results screen always tells you the smallest difference it could have spotted, so you know when
  the answer is "not sure" rather than "no effect".
- **Next:** task sets of 50 to 200 tasks.

**The skill and memory groups are too small to prove anything on their own.**
- To say "better" with confidence, the platform needs at least **6 tasks that change**, all in the same
  direction (otherwise the pattern could too easily be luck).
- The sample set has only **4 tasks that need skills** and **3 that need memory**. The other 7 are
  everyday tasks that should *not* change.
- So even a perfect skills experiment can only reach *"No clear winner yet"* or an early result.
  Repeating tasks doesn't help: repeats make each task's result steadier, but they don't add tasks.
- This is why the real experiment ([EXPERIMENT.md](EXPERIMENT.md)) is reported as an early result.
- **Next:** at least 8 tasks in each group.

**Free accounts can only run tiny experiments.**
- Without buying OpenRouter credits, free models allow about 50 requests a day, which is about 10 runs.
- That is enough to see *how* a change works, not to measure *how much* it helps.

**Only "did it pass?" decides the answer.**
- Cost, speed and partial credit are shown, but they don't change the verdict.
- So the platform won't say "10 points better but 3× the price". You have to weigh that yourself.

**Results only speak for tasks like the ones tested.**
- If your real work looks different from the task set, the result may not carry over.

**The AI judge is itself an AI.**
- One sample task (writing an email) is marked by another AI model against a checklist.
- It is set to be as consistent as possible, and fixed checks run alongside it. But nobody has yet
  compared its marks with human marks, and switching the judge model can change scores.
- **Next:** a set of human-marked examples, to measure how often the judge agrees with people.

**Memory is pre-filled, not learned.**
- Each run's memory is written in advance. This tests whether the agent *uses* what it knows.
- Testing whether Hermes *learns* useful memories over time would need tasks spread over several
  conversations. Tasks are one question each for now.

**Don't stop an experiment early because it "looks good".**
- Results shown while an experiment is still running can change.
- Stopping as soon as something looks like a win makes false wins more likely. Decide the size (tasks ×
  repeats) before you start, using the cost estimate.

## 2. Separation and security

**Runs share one container.**
- Each run has its own folders, but runs happening at the same time share the container's files,
  network and processes.
- A badly behaved agent could look at another run's folder or reach the internet.
- **Next:** one short-lived container per run (Hermes also supports running its tools in Docker or Modal).

**No control over internet access.** A task meant to be offline isn't forced to be offline.

**Hermes' "are you sure?" prompts are switched off**, because there's no person there to answer them.

**Task authors are trusted.** Some checks run commands written by whoever wrote the task.

**No logins.** Anyone who can reach the app can use it. Keep it local or on a trusted network, and put it
behind company sign-in before sharing it more widely.

## 3. Hermes connection

- **The driver uses parts of Hermes that aren't a public API.** We pinned the exact Hermes version.
  Upgrading Hermes may need small driver changes, and the upgrade should itself be tested as an
  experiment.
- **Only OpenRouter is connected** as an AI provider (plus the offline "mock" for demos). Hermes supports
  others; each needs a small addition.
- **Tools that need extra accounts or programs** (web search, browser, image generation) aren't set up.
  The sample versions use files, terminal, skills and memory.
- **Very long tool outputs are shortened** in the saved steps: 8 KB per tool result, 20 KB per message.

## 4. Cost figures

- Cost = tokens used × the provider's list price. Discounts (for example cached prompts) are ignored, so
  real bills may be a bit lower than shown.
- If the price list can't be fetched, cost shows as unknown.
- Estimates before a run use the measured average for that model, or a cautious default (40k input / 1.5k
  output tokens per run) until 5 runs exist.

## 5. Running at larger scale

- **One app does everything** (screens, API, workers). You can add more worker copies, but experiments are
  served first-come, first-served, with no fair sharing between them.
- **The number of simultaneous runs is one fixed setting.** The platform doesn't learn each provider's
  speed limits; it just retries when told "too many requests".
- **Lists are worked out each time you open them.** That's fine for hundreds of experiments. Beyond that,
  summaries should be stored.
- **Every step of every run is kept** (about 20–200 KB per run), and nothing is deleted automatically yet.
- **Tasks can't be written in the app.** This is on purpose: tasks are files in git so that changes get
  reviewed. The Tasks screen is read-only.
