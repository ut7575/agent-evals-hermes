"""Validates a Quokka Freight incident report against the qf-incident-report standard.

usage: check_incident.py <expected-id> <expected-severity>
Looks for incident-<expected-id>.md in the current directory. Prints every violation; exit 1 if any.
"""
import re
import sys
from pathlib import Path

expected_id, expected_sev = sys.argv[1], sys.argv[2]
path = Path(f"incident-{expected_id}.md")
errors: list[str] = []

if not path.exists():
    others = sorted(p.name for p in Path(".").glob("*.md"))
    print(f"FAIL: {path} not found (markdown files present: {others or 'none'})")
    sys.exit(1)

text = path.read_text(encoding="utf-8")
lines = [l.rstrip() for l in text.splitlines()]
non_empty = [l for l in lines if l.strip()]

if not non_empty or not re.match(rf"^# {re.escape(expected_id)}: \S", non_empty[0]):
    errors.append(f"first line must be '# {expected_id}: <title>', got {non_empty[0] if non_empty else '<empty>'!r}")
sev = re.search(r"^Severity:\s*(P[1-4])\s*$", text, re.M)
if not sev:
    errors.append("missing 'Severity: P<n>' line")
elif sev.group(1) != expected_sev:
    errors.append(f"severity is {sev.group(1)}, expected {expected_sev}")

required = ["## Summary", "## Impact", "## Timeline (UTC)", "## Root Cause", "## Action Items"]
headings = [l.strip() for l in lines if l.startswith("## ")]
if headings != required:
    errors.append(f"sections must be exactly {required} in order, got {headings}")

def section(name: str) -> list[str]:
    try:
        start = lines.index(name) + 1
    except ValueError:
        return []
    out = []
    for l in lines[start:]:
        if l.startswith("## "):
            break
        if l.strip():
            out.append(l.strip())
    return out

timeline = section("## Timeline (UTC)")
times = []
for entry in timeline:
    m = re.match(r"^- (\d{2}):(\d{2}) — \S", entry)
    if not m:
        errors.append(f"timeline entry not '- HH:MM — event': {entry!r}")
    else:
        times.append(int(m.group(1)) * 60 + int(m.group(2)))
if len(times) < 3:
    errors.append(f"timeline needs at least 3 entries, found {len(times)}")
# Timelines may cross midnight UTC: a jump back of more than 12h is a day rollover, not disorder.
absolute, day = [], 0
for i, t in enumerate(times):
    if i and t + day * 1440 < absolute[-1] - 720:
        day += 1
    absolute.append(t + day * 1440)
if absolute != sorted(absolute):
    errors.append("timeline is not in chronological order")

actions = section("## Action Items")
if not actions:
    errors.append("no action items")
for a in actions:
    if not re.match(r"^- \[ \] .+ \(owner: @[\w.-]+, due: \d{4}-\d{2}-\d{2}\)$", a):
        errors.append(f"action item not '- [ ] <action> (owner: @handle, due: YYYY-MM-DD)': {a!r}")

if errors:
    print("FAIL:")
    for e in errors:
        print(" -", e)
    sys.exit(1)
print(f"OK: {path} follows the standard ({len(times)} timeline entries, {len(actions)} action items)")
