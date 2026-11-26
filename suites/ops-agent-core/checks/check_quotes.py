"""Checks quotes.csv produced by the multi-parcel pricing task: per-parcel prices and the total line."""
import csv
import sys
from decimal import Decimal
from pathlib import Path

EXPECTED = {"P-01": "58.60", "P-02": "15.00", "P-03": "148.38", "P-04": "90.35", "P-05": "103.86", "P-06": "23.46"}
TOTAL = "439.65"

path = Path("quotes.csv")
if not path.exists():
    print("FAIL: quotes.csv not found")
    sys.exit(1)
with path.open(newline="", encoding="utf-8") as f:
    rows = list(csv.DictReader(f))
if not rows or set(rows[0]) != {"parcel_id", "price_usd"}:
    print(f"FAIL: header must be exactly parcel_id,price_usd; got {list(rows[0]) if rows else 'no rows'}")
    sys.exit(1)

errors = []
got = {r["parcel_id"].strip(): r["price_usd"].strip() for r in rows}
for pid, want in EXPECTED.items():
    have = got.get(pid)
    if have is None:
        errors.append(f"{pid}: missing")
    elif Decimal(have) != Decimal(want):
        errors.append(f"{pid}: {have} (expected {want})")
if "TOTAL" not in got:
    errors.append("TOTAL row missing")
elif Decimal(got["TOTAL"]) != Decimal(TOTAL):
    errors.append(f"TOTAL: {got['TOTAL']} (expected {TOTAL})")

correct = sum(1 for pid, want in EXPECTED.items() if got.get(pid) and Decimal(got[pid]) == Decimal(want))
print(f"{correct}/{len(EXPECTED)} parcel prices correct")
if errors:
    print("FAIL:", "; ".join(errors))
    sys.exit(1)
print("OK")
