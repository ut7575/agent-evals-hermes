import re

_PATTERN = re.compile(r"^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$")


def parse_duration(text: str) -> int:
    s = re.sub(r"\s+", "", text or "").lower()
    if not s:
        raise ValueError("empty duration")
    if s.isdigit():
        return int(s)
    m = _PATTERN.match(s)
    if not m or not any(m.groups()):
        raise ValueError(f"invalid duration: {text!r}")
    d, h, mi, sec = (int(g) if g else 0 for g in m.groups())
    return d * 86400 + h * 3600 + mi * 60 + sec
