# What it costs to run

> **Quick summary**
> - Almost all the cost is **paying the AI model** for each run. The platform itself is cheap or free.
> - A typical run used about **16,000 word-pieces (tokens) in and 1,100 out**. That's about **$0.002 per
>   run** on a small model like Haiku, or **$0** on a free model.
> - A full experiment (14 tasks × 2 versions × 3 repeats = 84 runs) costs about **$0.20–$1 on small
>   models** and about **$8–9 on the most powerful ones**.
> - Running it on a laptop costs nothing. A small shared server is about **$60–100 a month**.

**Tokens, in one line:** AI models charge by the *token*, a piece of a word (roughly ¾ of a word).
Prices are quoted per million tokens, separately for what you send in and what the model writes back.

## 1. Paying the AI model

### How the cost adds up

```
number of runs  = tasks × versions × repeats
cost            ≈ number of runs × (tokens in × price in + tokens out × price out)  + AI judge (tiny)
```

**Why "tokens in" is the big number.** An agent doesn't answer in one go. It thinks, uses a tool, reads
the result, and thinks again. Every time it asks the model, it resends everything so far: its
instructions, the list of tools and the whole conversation. So it sends far more than it receives,
usually 10 to 30 times more. A simple question needs about 1 call to the model; fixing code can need 5
to 15.

### Measured in the real experiment

Six real Hermes runs on a free model (see [EXPERIMENT.md](EXPERIMENT.md)). They cost $0. The last column
shows what the same runs would cost on Haiku 5.5 ($0.10 per million tokens in, $0.50 per million out), to
give a sense of scale.

| Run (task · version) | Calls to the model | Tokens in | Tokens out | Time | Cost on Haiku |
|---|---|---|---|---|---|
| Parcel price · old | 5 | 8,669 | 296 | 41 s | $0.0010 |
| Parcel price · + skills | 4 | 18,567 | 1,629 | 70 s | $0.0027 |
| Recall a key · old | 6 | 13,303 | 554 | 37 s | $0.0016 |
| Recall a key · + memory | 1 | 5,467 | 76 | 20 s | $0.0006 |
| Fix unit tests · old | 7 | 28,852 | 1,924 | 1 m 54 s | $0.0038 |
| Fix unit tests · no terminal | 8 | 23,158 | 2,286 | 2 m 4 s | $0.0035 |
| **Average per run** | **5.2** | **16,336** | **1,128** | **68 s** | **$0.0022** |

What this tells us:
- **Sending dominates:** on average 14× more tokens went in than came out.
- **Fixing code is the most expensive:** about 3× a simple question. Recalling a fact from memory was the
  cheapest run, because the answer was already in front of the agent.
- **Skills cost more tokens but get it right:** reading the pricing manual and doing the maths took about
  2.3× the tokens of the old version, which simply gave up.
- **Our estimates play safe:** until it has measured a model, the platform assumes 40,000 tokens in per
  run. Real runs here averaged about 16,000, so estimates come out higher than the real cost.

### Quick guide for a full experiment (84 runs)

| Model size | Example (price per million in · out) | ≈ per run* | ≈ 84 runs |
|---|---|---|---|
| Tiny | gpt-5-nano ($0.05 · $0.40) | $0.002 | ~$0.20 |
| Small | claude-haiku-5.5 ($0.10 · $0.50) | $0.005 | ~$0.40 |
| Medium | gpt-5-mini ($0.25 · $2.00) | $0.013 | ~$1.10 |
| Most powerful | claude-sonnet-5.5 ($2 · $10) | $0.10 | ~$8.50 |

\*Using the cautious 40,000 in / 1,500 out per run. Real runs vary 3–5× by task: simple questions are
much cheaper, coding tasks much more expensive.

**The AI judge** (used by one task to mark an email) adds about 2,500 tokens in and 300 out per run it
marks, about $0.0012 with gpt-5-mini. That is less than 1% of the total.

**Retries** only happen when the AI service fails (up to 3 attempts). Failed calls usually cost little
or nothing.

### Built-in brakes on spending
- **You see an estimate before you start**, and experiments over the budget are refused
  (`EXPERIMENT_BUDGET_USD`, default $10).
- **Every run has limits:** a maximum number of steps (default 25) and a time limit (default 5 minutes).
- **Spending is tracked live** per run, per version and per experiment, and published for monitoring
  tools (the `evals_cost_usd_total` metric).

## 2. Paying for machines

| Setup | What | ≈ per month |
|---|---|---|
| On a laptop (this repo) | Docker on your own computer | $0 |
| Small team | One cloud server (4 CPUs, 8 GB) running the app and 4–8 agents at once, plus a small managed database | $60–100 |
| Bigger | Extra worker servers, about 1 CPU and 1 GB per agent running at once | ~$15–25 per extra 4 agents |

- **Agents mostly wait** for the AI model to reply, so each uses little: about 150–300 MB of memory and
  little CPU, except while running things like tests.
- **Storage:** each run keeps its steps, conversation and files, about 20–200 KB. 10,000 runs take roughly
  0.5–2 GB.

## 3. Time

- **Starting a run** takes about 4 seconds. Hermes' standard command-line route took about 25 seconds,
  which is why we start it directly (DESIGN.md §6.2).
- **A run** usually takes 10 seconds to 2 minutes, depending on the task.
- **A full 84-run experiment** with 4 agents at a time takes roughly 10–20 minutes. More agents at once
  means faster, until the AI provider starts saying "too many requests". Those are retried and never
  counted as the agent's fault.
