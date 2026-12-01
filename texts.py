"""Group the debated speeches by legislative text.

A "text" is a legislative dossier of the Assemblée nationale: a bill (projet
ou proposition de loi), a resolution, a budget. Debates name it by its bill
number ("1191") or only by a title, so the match goes through the number
first and the title second, as for votes (``reference_data.py``).

Two cases are worth knowing:

- a joint discussion of several bills ("1573,1574") counts for each of its
  texts, which is what happened in the chamber;
- a bill number the open data cannot place in a dossier still makes a text
  (key ``N<number>``), shown with the title of its debate and no official link.

Sittings without a text (questions au gouvernement, motions de censure,
déclarations du gouvernement) belong to no group.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from reference_data import Dossier, ReferenceData, normalize_bill_number


DOSSIER_URL = "https://www.assemblee-nationale.fr/dyn/17/dossiers/{path}"


@dataclass
class TextGroup:
    uid: str
    title: str
    dossier: Dossier | None = None
    bill_numbers: set[str] = field(default_factory=set)
    speeches: list[dict] = field(default_factory=list)

    @property
    def url(self) -> str:
        return DOSSIER_URL.format(path=self.dossier.path or self.dossier.uid) if self.dossier else ""

    @property
    def procedure(self) -> str:
        return self.dossier.procedure if self.dossier else ""


def split_bill_numbers(bill_numbers: str) -> list[str]:
    numbers = (normalize_bill_number(part) for part in (bill_numbers or "").split(","))
    return list(dict.fromkeys(number for number in numbers if number))


def texts_of_speech(reference: ReferenceData, raw: dict) -> list[tuple[str, str, Dossier | None, str]]:
    """The texts a speech belongs to, as ``(key, title, dossier, bill number)``."""
    numbers = split_bill_numbers(raw.get("bill_number") or "")
    found: dict[str, tuple[str, str, Dossier | None, str]] = {}
    for number in numbers:
        dossier = reference.dossier_for_bill(number)
        if dossier is not None:
            found.setdefault(dossier.uid, (dossier.uid, dossier.title, dossier, number))
    if found:
        return list(found.values())
    for title in (raw.get("point_title"), raw.get("debate_topic")):
        dossier = reference.dossier_for_title(title or "") if title else None
        if dossier is not None:
            return [(dossier.uid, dossier.title, dossier, numbers[0] if numbers else "")]
    if numbers:
        title = (raw.get("debate_topic") or raw.get("point_title") or "").strip()
        return [(f"N{numbers[0]}", title or f"Texte n° {numbers[0]}", None, numbers[0])]
    return []


def group_speeches(reference: ReferenceData, raw_speeches: list[dict]) -> dict[str, TextGroup]:
    groups: dict[str, TextGroup] = {}
    for raw in raw_speeches:
        for key, title, dossier, number in texts_of_speech(reference, raw):
            group = groups.get(key)
            if group is None:
                group = groups[key] = TextGroup(uid=key, title=title, dossier=dossier)
            if number:
                group.bill_numbers.add(number)
            group.speeches.append(raw)
    return groups
