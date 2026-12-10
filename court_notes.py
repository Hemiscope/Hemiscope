"""The Cour des comptes' budget notes and their numbered recommendations.

Source: www.ccomptes.fr, whose legal notice allows reproducing the content provided the site is named,
the document is identified (date, title) and its meaning is not altered (`legal_terms` reads that text
for the job summary of the weekly collection, `scripts/collect_court_notes.py`).

Four kinds of note, from the exercise 2023 on:
- `note_execution`: the "note d'analyse de l'exécution budgétaire" (NEB) of each mission, a PDF listed on the
  page of the annual report on the State budget;
- `budget_etat`: that annual report ("Le budget de l'État en 2025 - Résultats et gestion");
- `certification`: "Certification des comptes de l'État - Exercice 2025";
- `finances_publiques`: "La situation et les perspectives des finances publiques" (its exercise is the year it
  is published in).

`parse_listing` reads one publication page (standard library `html.parser`), `extract_recommendations` reads the
text of the pages of one PDF (page texts come from `read_pdf_pages`, which needs the optional `court` extra).
Nothing is judged and nothing is paraphrased: the text of a recommendation is the Cour's, word for word as
printed after its number (the reuse terms forbid altering it); only line breaks and hyphenated line ends are
joined and running heads and page numbers are dropped. Its status ("réitérée", "nouvelle"...) and its addressee
are read from that text into two fields of their own, which never change the text.
"""

from __future__ import annotations

import csv
import io
import logging
import re
from collections.abc import Iterable, Mapping
from html.parser import HTMLParser
from pathlib import Path
from typing import NamedTuple
from urllib.parse import urljoin, urlparse

from state_accounts import fold, mission_slug

KINDS = ("note_execution", "budget_etat", "certification", "finances_publiques")
SITE = "https://www.ccomptes.fr"
NEB_CHAPTER = "notes d analyse de l execution budgetaire"
# The documents listed under the notes' heading that are not notes: press releases, speeches, data files.
NOT_A_NOTE = re.compile(r"communique|donnees|presentation|allocution|discours|reponses|synthese|conference")


class NoteRef(NamedTuple):
    """A note found on a publication page. `mission_label` is the mission as the Cour prints it ("" for a report)."""

    id: str
    title: str
    kind: str
    exercise: int
    published_on: str
    mission_label: str
    page_url: str
    pdf_url: str


class Recommendation(NamedTuple):
    """`text` is verbatim; `status` ("réitérée", "nouvelle"...) and `addressee` are read from it, None when it has none.
    `page` is the PDF page (from 1) where the recommendation starts, the one `#page=N` opens."""

    number: int
    text: str
    page: int
    status: str | None = None
    addressee: str | None = None


# ---------------------------------------------------------------------------------------------
# Publication pages


class _PageReader(HTMLParser):
    """Title, canonical link, publication date and the document links (with the chapter they sit under)."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ""
        self.canonical = ""
        self.date = ""
        self.links: list[tuple[str, str, str]] = []
        self.chapter = ""
        self._in_title = False
        self._in_chapter = False
        self._chapter_text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = {name: value or "" for name, value in attrs}
        classes = values.get("class", "").split()
        if tag == "title":
            self._in_title = True
        elif tag == "link" and values.get("rel") == "canonical":
            self.canonical = values.get("href", "")
        elif tag == "time" and "section" in classes and not self.date:
            self.date = values.get("datetime", "")[:10]
        elif tag == "h2" and "title_chapter" in classes:
            self._in_chapter = True
            self._chapter_text = []
        elif tag == "a" and "btn" in classes and values.get("data-document") and values.get("href"):
            self.links.append((values["href"], values["data-document"].strip(), self.chapter))

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self._in_title = False
        elif tag == "h2" and self._in_chapter:
            self._in_chapter = False
            self.chapter = fold(" ".join(self._chapter_text))

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title += data
        if self._in_chapter:
            self._chapter_text.append(data)


def classify_page(title: str, published_on: str) -> tuple[str, int] | None:
    """`(kind, exercise)` of a publication page from its title, None for any other page."""
    folded = fold(re.sub(r"\s*\|\s*Cour des comptes\s*$", "", title.strip()))
    year = int(published_on[:4]) if re.match(r"\d{4}-", published_on) else 0
    if match := re.match(r"le budget de l etat en (\d{4})\b", folded):
        return "budget_etat", int(match.group(1))
    # "Certification des comptes de l'État - Exercice 2025", and in 2023 "Certification des comptes 2023 de l'État".
    if match := re.match(r"certification des comptes (?:(\d{4}) )?de l etat\b(?:.*?\b(\d{4})\b)?", folded):
        if year_found := match.group(1) or match.group(2):
            return "certification", int(year_found)
    if re.match(r"la situation et les perspectives des finances publiques\b", folded) and year:
        return "finances_publiques", year
    return None


def parse_listing(html: str, base_url: str) -> list[NoteRef]:
    """The notes of one publication page: its report (the document called "Rapport") and, on the
    page of the State budget, each "note d'analyse de l'exécution budgétaire". The summary, the press
    release, the administrations' answers and the data files are not notes."""
    reader = _PageReader()
    reader.feed(html)
    title = " ".join(reader.title.split())
    title = re.sub(r"\s*\|\s*Cour des comptes\s*$", "", title)
    found = classify_page(title, reader.date)
    if found is None:
        return []
    kind, exercise = found
    page_url = reader.canonical or base_url
    refs: dict[str, NoteRef] = {}
    for href, label, chapter in reader.links:
        pdf_url = urljoin(base_url, href)
        if kind == "budget_etat" and chapter == NEB_CHAPTER:
            path = urlparse(pdf_url).path
            # Under that heading the page also lists the release, the data and the press speech: a file of
            # the site must be a PDF named NEB-..., a document page (2023) has only its label to go by.
            if NOT_A_NOTE.search(fold(label)) or (path.startswith("/sites/") and not re.search(r"neb-.*\.pdf$", path, re.I)):
                continue
            ref = NoteRef(
                f"neb-{exercise}-{mission_slug(label)}",
                f"Note d’analyse de l’exécution budgétaire {exercise} : {label}",
                "note_execution", exercise, reader.date, label, page_url, pdf_url,
            )
        elif not chapter and fold(label) == "rapport":
            ref = NoteRef(f"{kind}-{exercise}", title, kind, exercise, reader.date, "", page_url, pdf_url)
        else:
            continue
        refs.setdefault(ref.id, ref)
    return list(refs.values())


SITEMAP_PAGES = (
    re.compile(r"/fr/publications/le-budget-de-letat-en-(\d{4})-resultats-et-gestion$"),
    re.compile(r"/fr/publications/certification-des-comptes-de-letat-exercice-(\d{4})$"),
    re.compile(r"/fr/publications/certification-des-comptes-(\d{4})-de-letat$"),
    re.compile(r"/fr/publications/la-situation-et-les-perspectives-des-finances-publiques(?:-\d+)?$"),
)


def seed_urls(sitemap: str, min_exercise: int) -> list[str]:
    """The publication pages worth reading in the site's publications sitemap, newest first.

    The listings of ccomptes.fr take a query string, which its robots.txt forbids; the pages of the three
    reports have clean addresses. The report on public finances has no year in its address: it is kept when
    its last change is from `min_exercise` or later, and `parse_listing` then reads its real date."""
    found: list[tuple[str, str]] = []
    for block in re.findall(r"<url>(.*?)</url>", sitemap, re.S):
        loc = re.search(r"<loc>([^<]+)</loc>", block)
        if not loc:
            continue
        last = re.search(r"<lastmod>([^<]+)</lastmod>", block)
        changed = last.group(1) if last else ""
        for pattern in SITEMAP_PAGES:
            match = pattern.search(loc.group(1))
            if not match:
                continue
            year = int(match.group(1)) if match.groups() else int(changed[:4] or 0)
            if year >= min_exercise:
                found.append((changed, loc.group(1)))
            break
    return [url for _, url in sorted(found, reverse=True)]


class _LegalReader(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.blocks: list[tuple[str, str]] = []
        self._tag = ""
        self._text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if re.fullmatch(r"h[1-6]|p|li", tag):
            self._flush()
            self._tag = tag

    def handle_endtag(self, tag: str) -> None:
        if tag == self._tag:
            self._flush()

    def handle_data(self, data: str) -> None:
        if self._tag:
            self._text.append(data)

    def _flush(self) -> None:
        text = " ".join("".join(self._text).split())
        if self._tag and text:
            self.blocks.append((self._tag, text))
        self._tag, self._text = "", []


def legal_terms(html: str) -> str:
    """The section of the legal notice on reproducing the content, as printed (one paragraph per line)."""
    reader = _LegalReader()
    reader.feed(html)
    reader._flush()
    lines: list[str] = []
    inside = False
    for tag, text in reader.blocks:
        if tag.startswith("h"):
            if inside:
                break
            inside = "reproduction des contenus" in fold(text)
        elif inside:
            lines.append(text)
    return "\n".join(lines)


# ---------------------------------------------------------------------------------------------
# Missions


def mission_key(label: str) -> str:
    """How labels are compared: no case, accent or punctuation, and no "Mission" prefix."""
    return re.sub(r"^mission (?:interministerielle )?", "", fold(label))


DEFAULT_LABELS = Path(__file__).resolve().parent / "court" / "court_labels.csv"
# The Cour also writes a note for the State's revenue and levies: not missions, they have no page.
NON_MISSION = re.compile(r"^(?:recettes|depenses fiscales|prelevements)\b")


def is_non_mission(label: str) -> bool:
    return bool(NON_MISSION.match(mission_key(label)))


def load_label_codes(path: Path = DEFAULT_LABELS) -> dict[str, str]:
    """`court/court_labels.csv`: mission as the Cour prints it (key from `mission_key`) mapped to the accounts code
    of the mission it is today. A code is `MTB` or three digits; the two letters of an amendment (`TB`) are accepted."""
    if not path.is_file():
        return {}
    labels: dict[str, str] = {}
    with path.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            label, code = (row.get("mission_label") or "").strip(), (row.get("code") or "").strip().upper()
            if label and code:
                labels[mission_key(label)] = f"M{code}" if re.fullmatch(r"[A-Z]{2}", code) else code
    return labels


def resolve_mission_slugs(
    labels: Iterable[str],
    missions: Iterable[tuple[str, str, str]],
    label_codes: Mapping[str, str] | None = None,
    aliases: Mapping[str, str] | None = None,
) -> tuple[dict[str, str], list[str], list[str]]:
    """The slug of each label printed by the Cour, from the `(label, slug, code)` triples of the missions table.

    First the normalised label (`mission_key`); then `label_codes` (`load_label_codes`: renamed missions) gives
    an accounts code, which `aliases` (`state_accounts.load_aliases`) brings to the current one. Returns the
    slugs, the sorted labels that are not missions (revenue, tax expenditure, levies) and the sorted labels
    that match no mission."""
    by_key: dict[str, str] = {}
    by_code: dict[str, str] = {}
    for label, slug, code in missions:
        by_key.setdefault(mission_key(label), slug)
        by_code.setdefault(code, slug)
    slugs: dict[str, str] = {}
    non_missions: set[str] = set()
    unmatched: set[str] = set()
    for label in labels:
        slug = by_key.get(mission_key(label))
        if not slug and (code := (label_codes or {}).get(mission_key(label))):
            slug = by_code.get((aliases or {}).get(code, code))
        if slug:
            slugs[label] = slug
        elif is_non_mission(label):
            non_missions.add(label)
        else:
            unmatched.add(label)
    return slugs, sorted(non_missions), sorted(unmatched)


# ---------------------------------------------------------------------------------------------
# PDF text and recommendations


def read_pdf_pages(data: bytes) -> list[str]:
    """The text of each page of a PDF. Needs pypdf (`uv sync --extra court`), imported here only."""
    from pypdf import PdfReader

    # pypdf warns about every font it cannot fully decode, on every page: the text is fine without.
    logging.getLogger("pypdf").setLevel(logging.ERROR)
    pages: list[str] = []
    for page in PdfReader(io.BytesIO(data)).pages:
        try:
            pages.append(page.extract_text() or "")
        except Exception:  # a damaged page must not lose the others
            pages.append("")
    return pages


SUMMARY_HEADING = re.compile(r"^\W*(?:r[ée]capitulatif\s+des\s+)?recommandations?\W*$", re.I)
# "La Cour formule la recommandation suivante :", "..., la Cour réitère la recommandation suivante :", "la Cour
# formule une nouvelle recommandation :", "la Cour recommande de ... :": a clause that names the Cour and a
# recommendation and ends with a colon, possibly cut over two or three lines.
BODY_HEADING = re.compile(r"\bla Cour (?:formule|formulera|adresse|réitère|reformule|renouvelle|recommande)\b[^:]{0,300}:", re.I)
BOX_HEADING = re.compile(r"^_+\s*RECOMMANDATIONS?\s*_+$")
ANNEX_FOLLOW_UP = re.compile(r"Annexe\s+n\s*°\s*\d+\s*:\s*suivi des recommandations", re.I)
ITEM = re.compile(r"^(\d{1,2})\s*[.)]\s+(\S.*)$")
LONG_FORM = re.compile(r"^Recommandation\s+n\s*°\s*(\d{1,2})\b\s*[:.\-–]?\s*(.*)$")
PAGE_FURNITURE = re.compile(r"^\d+(?:\s+\d+)*$")
LABELS = r"(?:nouvelle|maintenue|reformulee|reiteree|reprise|reconduite|modifiee)"
LABEL = re.compile(rf"^(?:recommandations? )?{LABELS}(?: et {LABELS})*$")
# "(Recommandation réitérée) : ...", "Recommandation réitérée) : ..." (the Cour sometimes drops the opening
# parenthesis) and "Recommandation nouvelle : ...".
LEADING_LABEL = re.compile(r"^(?:\(?([^()]*)\)|([^():]{3,60}?)\s*:)\s*(.*)$")
LEADING_ADDRESSEE = re.compile(r"^\(([^)]*)\)\s*:\s*(\S.*)$")
TRAILING_PARENTHESIS = re.compile(r"^(.*?)[\s,]*\(([^)]*)\)\s*[.;]?\s*$")
HYPHEN_BREAK = re.compile(r"(?<=[a-zà-ÿ])-$")
HYPHEN_END = re.compile(r"(?<=[a-zà-ÿ0-9])-$")
FRAGMENT_BEFORE_HYPHEN = re.compile(r"([^\s-]+)-$")
# Prefixes whose hyphen stays when the compound goes on in the next line ("des sous-indicateur", "non-lucratif").
COMPOUND_PREFIXES = frozenset(
    "sous non auto quasi semi demi ex post pré anti contre inter intra extra vice néo mi arrière avant après "
    "au grand petit haut bas nord sud est ouest plus moins ci là".split()
)
MAX_LINES = 12


def _keeps_hyphen(text: str, line: str) -> bool:
    """Whether a hyphen at the end of `text` is a real one: the next line opens a proper noun, a figure or a compound prefix."""
    head = line[:1]
    fragment = FRAGMENT_BEFORE_HYPHEN.search(text).group(1).lower()
    return head.isupper() or head.isdigit() or fragment in COMPOUND_PREFIXES


def join_lines(lines: list[str]) -> str:
    """Printed lines as one line: a hyphen at a line end is kept before a capital, a figure or a compound prefix
    (sous-/indicateur, Île-de-/France), otherwise closed up (jus-/tice); the rest is joined by a space."""
    text = ""
    for line in lines:
        line = " ".join(line.split())
        if not text:
            text = line
        elif HYPHEN_END.search(text) and _keeps_hyphen(text, line):
            text = text + line
        elif HYPHEN_BREAK.search(text) and line[:1].islower():
            text = text[:-1] + line
        else:
            text = f"{text} {line}"
    return text


def parse_fields(text: str) -> tuple[str | None, str | None]:
    """The status and the addressee a recommendation's text names, without touching the text: a label such as
    "(Recommandation réitérée)", "Recommandation nouvelle :" or "(nouvelle)", at the start or the end, gives the
    status (lower case, "recommandation" left out); a parenthesis at the start before a colon, or at the end,
    that is not a label gives the addressee."""
    status = addressee = None

    def as_status(raw: str) -> str:
        return re.sub(r"^recommandations?\s+", "", " ".join(raw.split()).lower())

    rest = " ".join(text.split())
    while match := LEADING_LABEL.match(rest):
        label = match.group(1) or match.group(2)
        if not LABEL.match(fold(label)):
            break
        status = status or as_status(label)
        rest = match.group(3).lstrip(": ")
    if match := LEADING_ADDRESSEE.match(rest):
        if not LABEL.match(fold(match.group(1))):
            addressee = " ".join(match.group(1).split())
    while match := TRAILING_PARENTHESIS.match(rest):
        inner = " ".join(match.group(2).split())
        if LABEL.match(fold(inner)):
            status = status or as_status(inner)
        elif not addressee:
            addressee = inner
        else:
            break
        rest = match.group(1)
    return status, addressee


def _is_page_furniture(line: str) -> bool:
    """Running heads and page numbers: nothing, digits, or a short line in capitals."""
    if not line or PAGE_FURNITURE.match(line):
        return True
    return len(line) < 70 and any(char.isalpha() for char in line) and line == line.upper()


class _Item:
    def __init__(self, number: int, text: str, page: int, source: str) -> None:
        self.number, self.parts, self.page, self.source = number, [text], page, source
        self.done = text.rstrip().endswith((".", ";"))

    def add(self, line: str) -> None:
        self.parts.append(line)
        self.done = line.rstrip().endswith((".", ";")) or len(self.parts) >= MAX_LINES

    def recommendation(self) -> tuple[Recommendation, str]:
        text = join_lines(self.parts)
        status, addressee = parse_fields(text)
        return Recommendation(self.number, text, self.page, status, addressee), self.source


def _scan(pages: list[str]) -> list[tuple[Recommendation, str]]:
    """Every numbered recommendation in the pages, as `(recommendation, source)` in reading order;
    `source` is "summary" (the list at the start of a note) or "body" (the passage that makes it)."""
    found: list[_Item] = []
    current: _Item | None = None
    mode = ""
    seen_in_mode = 0
    stray = 0
    for number, text in enumerate(pages, 1):
        lines = [" ".join(raw.split()) for raw in text.splitlines()]
        carried = current is not None and not current.done
        for index, line in enumerate(lines):
            following = lines[index + 1] if index + 1 < len(lines) else ""
            if ANNEX_FOLLOW_UP.search(f"{line} {following}") and not re.search(r"\.{4,}", line):
                return [item.recommendation() for item in found]
            if carried:
                if _is_page_furniture(line):
                    continue
                carried = False
            if match := LONG_FORM.match(line):
                current = _Item(int(match.group(1)), match.group(2), number, "body")
                found.append(current)
                mode, seen_in_mode, stray = "long", 1, 0
                continue
            if SUMMARY_HEADING.match(line) and not BOX_HEADING.match(line):
                current, mode, seen_in_mode, stray = None, "summary", 0, 0
                continue
            if heading := BODY_HEADING.search(" ".join(lines[index : index + 3])):
                if "recommand" in heading.group(0).lower() and heading.start() < len(line):
                    current, mode, seen_in_mode, stray = None, "body", 0, 0
                    # The lines the heading goes over are not read again.
                    for later in range(index + 1, min(index + 3, len(lines))):
                        if len(" ".join(lines[index : later + 1])) <= len(heading.group(0)) + 1:
                            lines[later] = ""
                    continue
            if BOX_HEADING.match(line):
                continue
            if not mode:
                continue
            if mode in ("summary", "body") and (match := ITEM.match(line)):
                current = _Item(int(match.group(1)), match.group(2), number, mode)
                found.append(current)
                seen_in_mode, stray = seen_in_mode + 1, 0
                continue
            if current is not None and not current.done and line:
                current.add(line)
            elif line and not _is_page_furniture(line):
                # Something that is neither an item nor the end of one: the list is over, unless
                # it has not started (an introductory sentence under the heading).
                stray += 1
                if seen_in_mode or stray > 6:
                    current, mode = None, ""
            elif not line and current is not None:
                current.done = True
    return [item.recommendation() for item in found]


def extract_recommendations(pages: list[str]) -> list[Recommendation]:
    """The recommendations of a note, each number once, in number order.

    A note lists its recommendations at the start ("Recommandations", "Récapitulatif des recommandations")
    and makes them again in the body ("La Cour formule la recommandation suivante :", or "Recommandation n° 1
    (addressee) : ..." in older reports). The body wording and the page where the body version starts win;
    a note that only has the list keeps the list. The text is kept as printed (see the module docstring). The follow-up annex, which is about the previous year's
    recommendations, is not read. A recommendation that runs onto the next page keeps its first page."""
    chosen: dict[int, tuple[Recommendation, str]] = {}
    for found, source in _scan(pages):
        if not found.text:
            continue
        if found.number not in chosen or (chosen[found.number][1] == "summary" and source == "body"):
            chosen[found.number] = (found, source)
    return [found for _, (found, _) in sorted(chosen.items())]
