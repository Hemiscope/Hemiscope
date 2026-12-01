"""Read the questions of the Assemblée nationale open data (roadmap R6, R9, R11).

The archive holds one JSON file per question, each with a single root key
``question``. Empty values are ``null`` or the dict ``{"@xsi:nil": "true"}``,
and a repeated element is a list only when it repeats: both are normalised.
"""

from __future__ import annotations

import json
import zipfile
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

from amendments import child, text_of


@dataclass(frozen=True)
class Question:
    uid: str
    kind: str  # QE, QG or QOSD
    number: str
    author_acteur: str
    ministry: str
    subject: str
    asked_on: str
    answered_on: str
    status: str  # official closure code, '' while the question is open


def first(value: object) -> object:
    """A repeated element is a list only when it repeats: keep the first one."""
    if isinstance(value, list):
        return value[0] if value else None
    return value


def last(value: object) -> object:
    """The last of a repeated element (the current ministry attribution)."""
    if isinstance(value, list):
        return value[-1] if value else None
    return value


def ministry_of(body: dict) -> str:
    attrib = last(child(body, "minAttribs", "minAttrib"))
    return text_of(child(attrib, "denomination", "developpe")) or text_of(child(body, "minInt", "developpe"))


def subject_of(body: dict) -> str:
    analysis = child(body, "indexationAN", "analyses", "analyse")
    parts = [text_of(child(body, "indexationAN", "rubrique")), text_of(first(analysis))]
    return " : ".join(part for part in parts if part)


def asked_on_of(body: dict) -> str:
    asked = text_of(child(first(child(body, "textesQuestion", "texteQuestion")), "infoJO", "dateJO"))
    if asked:
        return asked
    # Government questions have no question text: only the sitting's JO date.
    return text_of(child(last(child(body, "minAttribs", "minAttrib")), "infoJO", "dateJO"))


def answered_on_of(body: dict) -> str:
    answered = text_of(child(first(child(body, "textesReponse", "texteReponse")), "infoJO", "dateJO"))
    if answered or text_of(child(body, "cloture", "codeCloture")) != "REP_PUB":
        return answered
    # A published answer sometimes lacks its text: the closure date is the JO date.
    return text_of(child(body, "cloture", "dateCloture"))


def question_from_json(raw: dict) -> Question:
    body = raw["question"]
    return Question(
        uid=text_of(body.get("uid")),
        kind=text_of(body.get("type")),
        number=text_of(child(body, "identifiant", "numero")),
        author_acteur=text_of(child(body, "auteur", "identite", "acteurRef")),
        ministry=ministry_of(body),
        subject=subject_of(body),
        asked_on=asked_on_of(body),
        answered_on=answered_on_of(body),
        status=text_of(child(body, "cloture", "codeCloture")),
    )


def iter_questions(archive: Path) -> Iterator[Question]:
    """Every question of the zip, in archive order, without extracting it."""
    with zipfile.ZipFile(archive) as zf:
        for name in zf.namelist():
            if name.endswith(".json"):
                yield question_from_json(json.loads(zf.read(name)))
