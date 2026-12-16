"""Read the amendments of the Assemblée nationale open data (roadmap R6, R10, R16).

The archive holds one JSON file per amendment, each with a single root key
``amendement``. Empty values are not ``null`` there but the dict
``{"@xsi:nil": "true"}``, and a repeated element is a list only when it
repeats: both are normalised here.
"""

from __future__ import annotations

import json
import re
import zipfile
from collections.abc import Iterator
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path

from text_utils import cut

# typeAuteur values seen in the data: Député, Rapporteur, Gouvernement.
# A rapporteur files on behalf of a committee, like any value not listed.
AUTHOR_KINDS = {"Député": "deputy", "Gouvernement": "government", "Rapporteur": "committee"}
BLOCK_TAGS = {"p", "div", "br", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "tr", "table"}


@dataclass(frozen=True)
class Amendment:
    uid: str
    number: str
    text_ref: str
    author_kind: str
    author_acteur: str
    author_organ: str
    cosigners: tuple[str, ...]
    article: str
    status: str
    # cycleDeVie.etatDesTraitements.etat.code as published (DI, ET, AC, IR..., RT); "" when nil.
    state: str
    filed_on: str
    summary: str
    # cycleDeVie.dateSort, day only: when the chamber decided the amendment ("" when nil).
    # Ties a public vote on an amendment to the amendment of its reading.
    decided_on: str = ""
    # corps.contenuAuteur.dispositif: the change proposed to the text, plain paragraphs ("" when nil).
    dispositif: str = ""
    # pointeurFragmentTexte.missionVisee: budget mission label and two-letter code ("" outside a budget text).
    mission: str = ""
    mission_code: str = ""
    # Euros moved, in payment credits (CP): the sum of the positive amounts over the programmes.
    credits_moved: int = 0
    # (programme label, AE, CP) in euros for each programme touched, signed, in the order published.
    programmes: tuple[tuple[str, int, int], ...] = ()


def text_of(value: object) -> str:
    """A string field; the nil marker, a missing value or a non-string is ''."""
    return value.strip() if isinstance(value, str) else ""


def child(value: object, *path: str) -> object:
    for key in path:
        if not isinstance(value, dict):
            return None
        value = value.get(key)
    return value


class ParagraphParser(HTMLParser):
    """Splits an HTML fragment into plain-text paragraphs."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.paragraphs: list[str] = [""]

    def handle_starttag(self, tag: str, attrs: list) -> None:
        if tag in BLOCK_TAGS:
            self.paragraphs.append("")

    def handle_endtag(self, tag: str) -> None:
        self.handle_starttag(tag, [])

    def handle_data(self, data: str) -> None:
        self.paragraphs[-1] += data


def summary_paragraph(html: str, limit: int = 500) -> str:
    """The first non-empty paragraph of an exposé sommaire as plain text, cut on a sentence end."""
    parser = ParagraphParser()
    parser.feed(html or "")
    parser.close()
    for paragraph in parser.paragraphs:
        paragraph = re.sub(r"\s+", " ", paragraph.replace("\xa0", " ")).strip()
        if paragraph:
            return cut(paragraph, limit)
    return ""


def plain_paragraphs(html: str, limit: int = 1500) -> str:
    """Every non-empty paragraph of an HTML fragment as plain text, one per line, cut at `limit`."""
    parser = ParagraphParser()
    parser.feed(html or "")
    parser.close()
    lines = [re.sub(r"\s+", " ", paragraph.replace("\xa0", " ")).strip() for paragraph in parser.paragraphs]
    text = "\n".join(line for line in lines if line)
    if len(text) <= limit:
        return text
    # The ellipsis tells the reader the change goes on at the source.
    head = text[: limit - 1]
    boundary = max(head.rfind(". "), head.rfind(".\n"), head.rfind("? "), head.rfind("! "))
    if boundary > limit // 2:
        return head[: boundary + 1] + "…"
    space = head.rfind(" ")
    return (head[:space] if space > limit // 2 else head).rstrip(" ,;:") + "…"


def cosigners_of(value: object) -> tuple[str, ...]:
    refs = value if isinstance(value, list) else [value]
    return tuple(ref for ref in (text_of(item) for item in refs) if ref)


def euros(value: object) -> int:
    """A signed amount published as a string ("-19691707"); anything else is 0."""
    try:
        return int(text_of(value))
    except ValueError:
        return 0


def programmes_of(body: dict) -> tuple[list[dict], bool]:
    """The programme rows of a budget amendment and whether they use the PLFR (end of year) shape.

    A single programme is an object, not a list.
    """
    content = child(body, "corps", "contenuAuteur")
    for key, supplementary in (("dispositifAmdtCreditPLF", False), ("dispositifAmdtCreditPLFR", True)):
        rows = child(content, key, "listeProgrammes", "programme")
        if rows:
            return [row for row in (rows if isinstance(rows, list) else [rows]) if isinstance(row, dict)], supplementary
    return [], False


def programme_moves(body: dict) -> list[tuple[str, int, int]]:
    """(label, AE, CP) in euros for each programme the amendment touches.

    PLFR amendments give an added and a cancelled amount (the latter already
    negative); the move is their sum.
    """
    rows, supplementary = programmes_of(body)
    if supplementary:
        return [
            (
                text_of(row.get("libelle")),
                euros(row.get("autorisationEngagementSupplementaire")) + euros(row.get("autorisationEngagementAnnule")),
                euros(row.get("creditPaiementSupplementaire")) + euros(row.get("creditPaiementAnnule")),
            )
            for row in rows
        ]
    return [
        (text_of(row.get("libelle")), euros(row.get("autorisationEngagement")), euros(row.get("creditPaiement")))
        for row in rows
    ]


def credits_moved(body: dict) -> int:
    """The money an amendment moves: the sum of its positive payment-credit amounts."""
    rows, supplementary = programmes_of(body)
    field = "creditPaiementSupplementaire" if supplementary else "creditPaiement"
    return sum(amount for amount in (euros(row.get(field)) for row in rows) if amount > 0)


def amendment_from_json(raw: dict) -> Amendment:
    body = raw["amendement"]
    author = child(body, "signataires", "auteur") or {}
    kind = AUTHOR_KINDS.get(text_of(child(author, "typeAuteur")), "committee")
    organ_field = "groupePolitiqueRef" if kind == "deputy" else "auteurRapporteurOrganeRef"
    return Amendment(
        uid=text_of(body.get("uid")),
        number=text_of(child(body, "identification", "numeroLong")),
        text_ref=text_of(body.get("texteLegislatifRef")),
        author_kind=kind,
        author_acteur=text_of(child(author, "acteurRef")),
        author_organ=text_of(child(author, organ_field)),
        cosigners=cosigners_of(child(body, "signataires", "cosignataires", "acteurRef")),
        article=text_of(child(body, "pointeurFragmentTexte", "division", "titre")),
        status=text_of(child(body, "cycleDeVie", "sort")),
        state=text_of(child(body, "cycleDeVie", "etatDesTraitements", "etat", "code")),
        filed_on=text_of(child(body, "cycleDeVie", "dateDepot")),
        decided_on=text_of(child(body, "cycleDeVie", "dateSort"))[:10],
        summary=summary_paragraph(text_of(child(body, "corps", "contenuAuteur", "exposeSommaire"))),
        dispositif=plain_paragraphs(text_of(child(body, "corps", "contenuAuteur", "dispositif"))),
        mission=text_of(child(body, "pointeurFragmentTexte", "missionVisee", "libelleMission")),
        mission_code=text_of(child(body, "pointeurFragmentTexte", "missionVisee", "codeMissionMinefi")),
        credits_moved=credits_moved(body),
        programmes=tuple(programme_moves(body)),
    )


def iter_amendments(archive: Path) -> Iterator[Amendment]:
    """Every amendment of the zip, in archive order, without extracting it. Duplicates are kept."""
    with zipfile.ZipFile(archive) as zf:
        for name in zf.namelist():
            if name.endswith(".json"):
                yield amendment_from_json(json.loads(zf.read(name)))
