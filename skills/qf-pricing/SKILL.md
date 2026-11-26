---
name: qf-pricing
description: "Quokka Freight parcel pricing rules: chargeable weight, zone rates, surcharges, loyalty discounts and rounding. Use for any Quokka Freight shipping quote."
version: 1.0.0
author: Agent Evals sample suite
license: MIT
metadata:
  hermes:
    tags: [pricing, shipping, quokka-freight]
---

# Quokka Freight — Parcel Pricing Standard (v3)

Use these rules for **every** Quokka Freight quote. Apply the steps in order.

## 1. Chargeable weight
- Volumetric weight (kg) = length × width × height (cm) ÷ **5000**.
- Chargeable weight = the **greater** of actual weight and volumetric weight.
- Round the chargeable weight **up** to the next **0.5 kg** (e.g. 12.01 → 12.5, 12.0 → 12.0).

## 2. Base charge (per chargeable kg)
| Zone | Rate (USD/kg) |
|------|---------------|
| A    | 2.10          |
| B    | 3.40          |
| C    | 5.75          |

## 3. Surcharges
- **Fuel surcharge:** 12% of the base charge.
- **Remote area surcharge:** flat **$18.00** when the destination postcode starts with `9`.

## 4. Minimum charge
- If base + surcharges is below **$15.00**, raise it to $15.00 (before any discount).

## 5. Loyalty discount (applied last, to the whole amount)
- Gold: 8% off · Silver: 4% off · Standard: none.

## 6. Rounding
- Round only the **final** price per parcel to 2 decimals, half up. Never round intermediate values.
- A multi-parcel total is the sum of the rounded per-parcel prices.

## Worked example
Zone A, 3 kg actual, 30×20×10 cm, postcode 2040, Silver:
volumetric = 6000/5000 = 1.2 → chargeable 3.0 kg · base 6.30 · fuel 0.756 → 7.056 · minimum → 15.00 · Silver −4% → **14.40**
