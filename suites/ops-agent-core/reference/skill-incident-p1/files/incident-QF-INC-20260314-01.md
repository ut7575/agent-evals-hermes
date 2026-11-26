# QF-INC-20260314-01: Quotes API outage after v4.12.0 deploy
Severity: P1

## Summary
The quotes service crash-looped (OOMKilled) after the v4.12.0 deploy, so customers could not get quotes.
A rollback and a throttled cache warm-up restored service.

## Impact
Customers received HTTP 503 from POST /api/quotes for 49 minutes (14:02-14:51 UTC).

## Timeline (UTC)
- 13:55 — v4.12.0 deployed
- 14:02 — synthetic checks fail, customers see 503
- 14:06 — @dana.ruiz paged and acknowledges
- 14:15 — pods found OOMKilled
- 14:20 — rollback to v4.11.3 started
- 14:38 — rollback done; cache warmer stampedes the DB
- 14:51 — warm-up throttled, service recovered

## Root Cause
v4.12.0 loaded the full rate table (all zones x all years), growing memory from 40MB to 900MB and causing OOM kills.

## Action Items
- [ ] Add memory limit alerts for the quotes service (owner: @dana.ruiz, due: 2026-03-31)
- [ ] Validate rate table size in CI (owner: @li.chen, due: 2026-03-31)
- [ ] Rate-limit cache warm-up by default (owner: @sam.patel, due: 2026-03-31)
