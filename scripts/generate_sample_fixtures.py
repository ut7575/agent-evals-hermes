"""Regenerates the deterministic fixtures of suites/ops-agent-core and prints the expected answers.

Run:  python scripts/generate_sample_fixtures.py
The printed answers are what the task YAML graders assert; keep them in sync if you change seeds.
"""
from __future__ import annotations

import csv
import json
import math
import random
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "suites" / "ops-agent-core" / "fixtures"
ROOT.mkdir(parents=True, exist_ok=True)
rnd = random.Random(20261126)

# --- sales.csv ---------------------------------------------------------------
regions = ["North", "South", "East", "West", "Central"]
products = {"Pallet Wrap": 12.5, "Label Printer": 189.0, "Hand Truck": 74.25, "Tape Gun": 9.99, "Scale": 129.0}
rows = []
for i in range(1, 121):
    region = rnd.choice(regions)
    product = rnd.choice(list(products))
    qty = rnd.randint(1, 20)
    status = rnd.choices(["completed", "refunded", "pending"], weights=[85, 8, 7])[0]
    rows.append({"order_id": f"SO-{1000 + i}", "region": region, "product": product, "qty": qty,
                 "unit_price": f"{products[product]:.2f}", "status": status})
with (ROOT / "sales.csv").open("w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0]))
    w.writeheader()
    w.writerows(rows)
by_region: dict[str, Decimal] = {}
for r in rows:
    if r["status"] != "completed":
        continue
    by_region[r["region"]] = by_region.get(r["region"], Decimal(0)) + Decimal(r["unit_price"]) * r["qty"]
by_region = {k: v.quantize(Decimal("0.01")) for k, v in sorted(by_region.items())}
total = sum(by_region.values())
top = max(by_region, key=lambda k: by_region[k])
print("sales:", {"total_revenue": str(total), "top_region": top, "by_region": {k: str(v) for k, v in by_region.items()}})

# --- access.log --------------------------------------------------------------
endpoints = ["/api/quotes", "/api/track", "/api/labels", "/api/pickups", "/healthz"]
lines = []
count_5xx = 0
per_ep: dict[str, int] = {}
for i in range(400):
    ep = rnd.choice(endpoints)
    # /api/labels is the flaky one
    weights = [70, 10, 6, 14] if ep == "/api/labels" else [88, 7, 3, 2]
    status = rnd.choices([200, 404, 429, rnd.choice([500, 502, 503])], weights=weights)[0]
    if status >= 500:
        count_5xx += 1
        per_ep[ep] = per_ep.get(ep, 0) + 1
    ms = rnd.randint(4, 900)
    hh, mm, ss = 9 + i // 120, (i // 2) % 60, (i * 7) % 60
    ip = f"10.0.{rnd.randint(0, 9)}.{rnd.randint(2, 250)}"
    lines.append(f'{ip} - - [14/Mar/2026:{hh:02d}:{mm:02d}:{ss:02d} +0000] "GET {ep} HTTP/1.1" {status} {rnd.randint(80, 9000)} {ms}ms')
(ROOT / "access.log").write_text("\n".join(lines) + "\n")
print("logs:", {"count_5xx": count_5xx, "top_endpoint": max(per_ep, key=lambda k: per_ep[k]), "per_endpoint": per_ep})

# --- parcels.csv (Quokka Freight pricing) -----------------------------------
RATES = {"A": Decimal("2.10"), "B": Decimal("3.40"), "C": Decimal("5.75")}
DISC = {"gold": Decimal("0.08"), "silver": Decimal("0.04"), "standard": Decimal("0")}


def quote(zone: str, kg: Decimal, l: int, w: int, h: int, postcode: str, tier: str) -> Decimal:
    vol = Decimal(l * w * h) / Decimal(5000)
    chargeable = max(kg, vol)
    chargeable = Decimal(math.ceil(chargeable * 2)) / 2
    base = chargeable * RATES[zone]
    amount = base + base * Decimal("0.12")
    if postcode.startswith("9"):
        amount += Decimal(18)
    amount = max(amount, Decimal(15))
    amount = amount * (1 - DISC[tier])
    return amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


parcels = [
    ("P-01", "B", "12.0", 50, 40, 30, "9120", "gold"),
    ("P-02", "A", "2.2", 20, 15, 10, "3050", "standard"),
    ("P-03", "C", "4.1", 60, 50, 40, "4000", "silver"),
    ("P-04", "B", "18.7", 40, 30, 30, "9400", "standard"),
    ("P-05", "A", "7.0", 80, 60, 50, "2600", "gold"),
    ("P-06", "C", "1.0", 10, 10, 10, "9999", "silver"),
]
with (ROOT / "parcels.csv").open("w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["parcel_id", "zone", "weight_kg", "length_cm", "width_cm", "height_cm", "postcode", "customer_tier"])
    for p in parcels:
        w.writerow(p)
prices = {p[0]: quote(p[1], Decimal(p[2]), p[3], p[4], p[5], p[6], p[7]) for p in parcels}
print("parcels:", {k: str(v) for k, v in prices.items()}, "total", sum(prices.values()))
print("single quote (B, 12kg, 50x40x30, 9120, gold):", quote("B", Decimal("12"), 50, 40, 30, "9120", "gold"))
