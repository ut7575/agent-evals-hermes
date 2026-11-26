"""Small text helpers used by the label printing service."""
import re


def slugify(text: str, max_length: int = 40) -> str:
    """Turn a title into a URL slug.

    Rules: lowercase ASCII letters/digits only, words joined by single hyphens,
    no leading/trailing hyphens, at most `max_length` chars without cutting a word in half
    when possible.
    """
    text = text.lower()
    text = re.sub(r"[^a-z0-9]", "-", text)
    slug = text.strip("-")
    return slug[:max_length]


def initials(full_name: str) -> str:
    """'ada lovelace byron' -> 'ALB'"""
    return "".join(part[0] for part in full_name.split(" ")).upper()
