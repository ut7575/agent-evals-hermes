---
name: qf-incident-report
description: "Quokka Freight incident report standard: report ID and file naming, severity levels P1-P4, mandatory sections and formats. Use when writing any Quokka Freight incident report or postmortem."
version: 1.0.0
author: Agent Evals sample suite
license: MIT
metadata:
  hermes:
    tags: [incident, postmortem, sre, quokka-freight]
---

# Quokka Freight — Incident Report Standard

Every incident report MUST follow this standard exactly; reports are parsed by tooling.

## Report ID and file name
- ID format: `QF-INC-<YYYYMMDD>-<NN>` where the date is the **UTC date the incident started** and `NN` is the
  two-digit sequence for that day (first incident of the day = `01`).
- Save the report as `incident-<ID>.md` in the current working directory, e.g. `incident-QF-INC-20260101-01.md`.

## Severity (choose exactly one)
- **P1** — customer-facing outage longer than 30 minutes, or any customer data loss.
- **P2** — customer-facing degradation, or a customer-facing outage of 30 minutes or less.
- **P3** — internal-only impact (staff tools, internal dashboards, batch jobs) with no customer impact.
- **P4** — no impact (near miss).

## Required layout (in this order)
```
# <ID>: <short title>
Severity: <P1|P2|P3|P4>

## Summary
<2-4 sentences>

## Impact
<who/what was affected, duration in minutes>

## Timeline (UTC)
- HH:MM — <event>
- HH:MM — <event>

## Root Cause
<technical cause>

## Action Items
- [ ] <action> (owner: @<handle>, due: YYYY-MM-DD)
```

Rules:
- Timeline entries use 24h `HH:MM`, an em dash (`—`), and are in chronological order.
- Every action item has an owner handle and a due date in ISO format.
- Do not add other top-level (`##`) sections.
