"""Small text helpers shared by describe_texts.py and amendments.py."""

from __future__ import annotations

import re


def cut(text: str, limit: int) -> str:
    """The text up to ``limit`` characters, ended on a sentence boundary when possible."""
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= limit:
        return text
    head = text[:limit]
    boundary = max(head.rfind(". "), head.rfind("? "), head.rfind("! "))
    return head[: boundary + 1] if boundary > limit // 2 else head
