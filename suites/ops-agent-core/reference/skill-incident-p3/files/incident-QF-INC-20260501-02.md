# QF-INC-20260501-02: Analytics ETL failed on full disk
Severity: P3

## Summary
The nightly ETL for the internal analytics warehouse failed because etl-worker-2 ran out of disk.
Internal dashboards were stale for about three hours; no customers were affected.

## Impact
Internal ops dashboards (staff only) were stale for ~185 minutes. No customer impact.

## Timeline (UTC)
- 22:40 — ETL job fails: disk full on etl-worker-2
- 23:05 — alert fires, @omar.haddad acknowledges
- 00:10 — temp files cleaned, job restarted
- 01:45 — job completes

## Root Cause
Temp files from a cancelled backfill were never cleaned up and ETL workers had no disk usage alert.

## Action Items
- [ ] Add disk usage alerting for ETL workers (owner: @omar.haddad, due: 2026-05-15)
- [ ] Auto-clean temp dir after backfills (owner: @li.chen, due: 2026-05-22)
