# Known limits

> **Quick summary**
> - This is a working first version. It does what the assignment asks, and these are the areas we would
>   grow next.
> - The biggest one: **bigger experiments give firmer answers.** The sample task set is good for showing
>   *how* a change works. A larger task set would *prove* how much it helps.
> - It is set up for **one team, run locally or on a trusted network**.

## Results

| Limit | What it means | What's next |
|---|---|---|
| **Small task sets give rough answers** | With 14 tasks, the platform can reliably spot big differences (around 20–30 points). Smaller improvements show as "No clear winner yet". The Results screen always says how big a difference it could spot. | Larger task sets (50+ tasks) |
| **Few skill and memory tasks** | A firm "better" needs at least 6 tasks that change. The sample set has 4 skill tasks and 3 memory tasks, so it shows these effects but can't prove them alone. That's why the real experiment is reported as an early result. | At least 8 tasks per group |
| **Free accounts run small experiments** | A free OpenRouter account allows about 10 runs a day. That's enough to try a change, not to measure it. | Add credit for bigger runs |
| **Pass rate decides the answer** | Cost and speed are shown next to the result, but you weigh them yourself. | A combined "better for the cost" view |
| **One task is marked by an AI judge** | The email task is graded by another AI model against a checklist, with fixed checks alongside it. | Compare its marks with human marks |
| **Memory is pre-filled** | Each run starts with its memory already written. This tests whether the agent *uses* what it knows, not whether it *learns* over time. | Tasks that span several conversations |
| **Results update while running** | Numbers can change until the experiment finishes, so it's best to decide the size before starting. | Early stopping, done safely |

## Setup and security

| Limit | What it means | What's next |
|---|---|---|
| **Runs share one container** | Each run gets its own folders inside the same container. That's fine for our own trusted tasks. | One container per run |
| **No logins** | It's meant for local use or a trusted network. | Company sign-in |
| **Task files are trusted** | Some checks run commands written by the task author. | Review tasks like code (they already live in git) |

## Hermes and providers

| Limit | What it means | What's next |
|---|---|---|
| **Hermes version is pinned** | We use one fixed Hermes version so results are repeatable. Upgrading is a small driver update. | Treat each upgrade as its own experiment |
| **OpenRouter is the one connected provider** | It gives access to many models with one key. Hermes supports others too. | Add providers as needed |
| **Some tools aren't set up** | Web search, browser and image tools need extra accounts, so the sample versions use files, terminal, skills and memory. | Enable them per need |

## Cost and scale

| Limit | What it means | What's next |
|---|---|---|
| **Costs use list prices** | Real bills can be a little lower (for example with cached prompts). | Use the provider's billed amounts |
| **One app does everything** | The screens, API and workers share one app. You can add more worker copies when needed. | Fair sharing between experiments |
| **Run details are kept forever** | Each run stores about 20–200 KB of steps and files. | Automatic clean-up of old runs |
| **Tasks are written as files** | This is on purpose: changes to tasks get reviewed in git. The Tasks screen is for reading. | A simple task editor |
