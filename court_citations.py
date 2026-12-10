"""Sentences of the debates that name the French Cour des comptes.

A citation is the full sentence around the mention, shown with the speech it
comes from. The same rules apply to every speaker and group: this is matching
and quoting, no judgement.

Rules:
- "Cour des comptes" matches whatever the case and the spacing (several spaces,
  a non-breaking space, a line break). "Cour des comptes européenne" and "Cour
  des comptes de l'Union européenne" are the European court: not counted.
- A regional or territorial chamber of accounts ("chambre régionale des
  comptes", "chambres régionales et territoriales des comptes", "CRTC") is
  counted and marked body "crtc", and so are the overseas financial courts
  ("cour des comptes de la Polynésie française", "... de Nouvelle-Calédonie",
  "chambre territoriale des comptes de la Polynésie"). A sentence naming both
  the French Cour and one of these is marked "cour".
- One citation per sentence, however many times it names the body. Sentences
  end on . ! ? ; or a line break, but not on "M.", "Mme", "art." and the like.
- A quote is at most 400 characters. A longer sentence is cut around the first
  mention at word boundaries, with "…" where text was dropped.

Amendments: no table of their own. `amendments.summary` is tested with the
same expression, in two steps. `AMENDMENT_SQL_PREFILTER` is a SQL condition
that keeps a superset of the rows (use it in a WHERE clause), then
`mentions_court(summary)` applies the exact rule in Python.
"""

from __future__ import annotations

import re
from typing import Literal

Body = Literal["cour", "crtc"]
Citation = tuple[str, Body]

QUOTE_MAX_CHARS = 400
ELLIPSIS = "…"

# Accented letters are optional where French writes them, so "regionale" matches too.
_E = "[eéèêë]"
# Overseas financial courts, counted with the regional chambers (body "crtc").
_OVERSEAS_PLACE = rf"\s+de\s+(?:la\s+)?(?:polyn{_E}sie|nouvelle[\s-]+cal{_E}donie)\b"
COUR_RE = re.compile(
    rf"\bcour\s+des\s+comptes\b(?!\s+europ[eéèêë]enne|\s+de\s+l['’]\s*(?:union|ue)\b|{_OVERSEAS_PLACE})",
    re.IGNORECASE,
)
CRTC_RE = re.compile(
    rf"\bchambres?\s+(?:r{_E}gionales?|territoriales?)(?:\s+et\s+(?:r{_E}gionales?|territoriales?))?\s+des\s+comptes\b"
    r"|\bCRTC\b"
    rf"|\bcour\s+des\s+comptes{_OVERSEAS_PLACE}",
    re.IGNORECASE,
)
# Every spelling of the bigram, European court included: what the coverage compares to.
BIGRAM_RE = re.compile(r"\bcour\s+des\s+comptes\b", re.IGNORECASE)

AMENDMENT_SQL_PREFILTER = "(summary LIKE '%cour%des%comptes%' OR summary LIKE '%chambre%des%comptes%' OR summary LIKE '%CRTC%')"

_BOUNDARY_RE = re.compile(r"[.!?;]+(?=\s|$)|\n+")
# Words whose full stop does not end a sentence.
_ABBREVIATIONS = {"m", "mm", "mme", "mmes", "mlle", "mlles", "me", "dr", "pr", "art", "arts", "no", "nos", "cf", "p", "pp", "vol", "min", "sec"}
# Looked for in a short tail only: the cost of a full stop must not grow with the speech.
_LAST_WORD_RE = re.compile(r"(?<![^\W\d_])([^\W\d_]+)\.$")
_TAIL_CHARS = 20


def _ends_sentence(text: str, match: re.Match[str]) -> bool:
    """False for a full stop that closes an abbreviation ("M.", "art.") or an initial."""
    mark = match.group()
    if mark != ".":
        return True
    word = _LAST_WORD_RE.search(text, max(0, match.start() - _TAIL_CHARS), match.end())
    if word is None:
        return True
    token = word.group(1)
    return not (token.lower() in _ABBREVIATIONS or (len(token) == 1 and token.isupper()))


def _sentences(text: str) -> list[str]:
    """The sentences of the text. A closing . ! or ? stays in the sentence, a ; or a line break does not."""
    sentences = []
    start = 0
    for match in _BOUNDARY_RE.finditer(text):
        if not _ends_sentence(text, match):
            continue
        keep = match.end() if match.group()[0] in ".!?" else match.start()
        sentences.append(text[start:keep])
        start = match.end()
    sentences.append(text[start:])
    return sentences


def _window(sentence: str, mention: tuple[int, int]) -> str:
    """The sentence, or at most QUOTE_MAX_CHARS of it around the mention, cut between words."""
    words = list(re.finditer(r"\S+", sentence))
    if len(sentence) <= QUOTE_MAX_CHARS:
        return sentence
    first = next(i for i, w in enumerate(words) if w.end() > mention[0])
    last = max(i for i, w in enumerate(words) if w.start() < mention[1])
    lo, hi = first, last

    def render(a: int, b: int) -> str:
        body = sentence[words[a].start():words[b].end()]
        return (ELLIPSIS if a > 0 else "") + body + (ELLIPSIS if b < len(words) - 1 else "")

    grew = True
    while grew:
        grew = False
        # Alternate sides so the mention stays near the middle.
        for side in ("left", "right"):
            a, b = (lo - 1, hi) if side == "left" else (lo, hi + 1)
            if a < 0 or b >= len(words):
                continue
            if len(render(a, b)) <= QUOTE_MAX_CHARS:
                lo, hi = a, b
                grew = True
    return render(lo, hi)


def find_citations(text: str) -> list[Citation]:
    """One (quote, body) per sentence that names the Cour des comptes or a regional chamber."""
    if not mentions_court(text):
        return []
    citations: list[Citation] = []
    for raw in _sentences(text or ""):
        cour = COUR_RE.search(raw)
        crtc = CRTC_RE.search(raw)
        if cour is None and crtc is None:
            continue
        # Collapse spacing first, then find the mention again in the clean sentence.
        sentence = re.sub(r"\s+", " ", raw).strip()
        regex, body = (COUR_RE, "cour") if cour else (CRTC_RE, "crtc")
        mention = regex.search(sentence)
        citations.append((_window(sentence, mention.span()), body))
    return citations


def mentions_court(text: str) -> bool:
    """True when the text names the Cour des comptes or a regional chamber, by the rules above."""
    return bool(COUR_RE.search(text or "") or CRTC_RE.search(text or ""))
