"""The exposé des motifs of a text, quoted word for word (roadmap R5, layer 2).

Every bill and every proposition opens with its exposé des motifs: the reasons its
author gives for it. A text page quotes its first paragraphs, attributed to the
author (« Selon le Gouvernement » for a bill), and links to the whole document.

Where it comes from, the same rule for every text: the first document deposited in
the dossier, whatever the chamber.

- Filed at the Assemblée: the official HTML of the document in the open data
  (``/dyn/opendata/<uid>.html``), which holds the exposé before the articles.
- Filed at the Sénat first: the copy the Sénat transmits to the Assemblée has no
  exposé, so it is read on senat.fr, which publishes it on a page of its own
  (``/leg/exposes-des-motifs/<pjl|ppl><session>-<number>-expose.html``).

The open data has no archive of the documents' content: one page is fetched per
dossier debated in the Assemblée, by ``scripts/download_open_data.py`` right after
the dossiers archive. A page that cannot be read gives no exposé, and the text page
then shows no block rather than anything else in its place.

Standard library only.
"""

from __future__ import annotations

import json
import re
import sys
import time
import urllib.error
import urllib.request
from html.parser import HTMLParser
from pathlib import Path
from typing import Callable, Iterable, Iterator

ASSEMBLY_URL = "https://www.assemblee-nationale.fr/dyn/opendata/{uid}.html"
SENATE_URL = "https://www.senat.fr/leg/exposes-des-motifs/{kind}{session:02d}-{number:03d}-expose.html"
# Deposited texts whose exposé is quoted: bills, propositions of law and of resolution.
KINDS = {"PRJL": "government", "PION": "author", "PNRE": "author"}
SENATE_KINDS = {"PRJL": "pjl", "PION": "ppl"}

HEADING = "EXPOSÉ DES MOTIFS"
SALUTATION = re.compile(r"^mesdames,?\s+messieurs,?$", re.I)
# Where the motives end: the title of the text itself, its first article, or the signatures.
END = re.compile(r"^(PROPOSITION DE (LOI|RÉSOLUTION)|PROJET DE LOI|Proposition de (loi|résolution)\b|Projet de loi\b|Article (1|premier|unique)\b|ARTICLE (1|PREMIER|UNIQUE)\b|Décret de présentation)")
# Paragraphs kept per text: enough for the excerpt, never the whole document.
KEEP_CHARS = 3000

EXCERPT_MIN = 600
EXCERPT_MAX = 900
HARD_MAX = 1500
TERMINAL = re.compile(r"[.!?…][»)\"”]?$")
# An end of sentence: a full stop, a question or exclamation mark, then a capital.
SENTENCE_END = re.compile(r"[.!?…][»)]?(?=\s+[«(\"]?[A-ZÀ-ÖØ-Þ0-9])")
# A dot after these is an abbreviation, not the end of a sentence.
ABBREVIATIONS = {"M", "MM", "Mme", "Mmes", "Mlle", "Dr", "Pr", "Me", "St", "art", "cf", "n", "no", "p", "al", "etc", "env", "ex", "vol", "chap"}

BLOCKS = {"p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6", "td", "section", "br", "tr", "table", "blockquote"}
SKIP = {"style", "script", "head", "title"}


def plain(text: str) -> str:
    """Spaces as a reader sees them: no-break spaces and runs of whitespace become one space."""
    text = text.replace("‑", "-").replace("­", "")
    return re.sub(r"[\s   ]+", " ", text).strip()


class _Blocks(HTMLParser):
    """The text of each block of a page, in order; inline tags (span, sup, em) are joined."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.blocks: list[str] = []
        self._buffer: list[str] = []
        self._skip = 0

    def _flush(self) -> None:
        text = plain("".join(self._buffer))
        if text:
            self.blocks.append(text)
        self._buffer = []

    def handle_starttag(self, tag: str, attrs) -> None:
        if tag in SKIP:
            self._skip += 1
        elif tag in BLOCKS:
            self._flush()

    def handle_endtag(self, tag: str) -> None:
        if tag in SKIP:
            self._skip = max(0, self._skip - 1)
        elif tag in BLOCKS:
            self._flush()

    def handle_data(self, data: str) -> None:
        if not self._skip:
            self._buffer.append(data)

    def close(self) -> None:
        super().close()
        self._flush()


def motive_paragraphs(html: str) -> list[str]:
    """The paragraphs of the exposé des motifs, word for word, up to about KEEP_CHARS signs."""
    parser = _Blocks()
    parser.feed(html)
    parser.close()
    blocks = parser.blocks
    try:
        start = next(index for index, block in enumerate(blocks) if block == HEADING)
    except StopIteration:
        return []
    paragraphs: list[str] = []
    size = 0
    for block in blocks[start + 1:]:
        if SALUTATION.match(block) and not paragraphs:
            continue
        if END.match(block):
            break
        paragraphs.append(block)
        size += len(block)
        if size >= KEEP_CHARS:
            break
    return paragraphs


def _sentences(paragraph: str) -> list[str]:
    """A paragraph cut at the end of each sentence, abbreviations excepted."""
    pieces: list[str] = []
    start = 0
    for match in SENTENCE_END.finditer(paragraph):
        before = re.search(r"(\w+)\.$", paragraph[start:match.start() + 1])
        if before and (before.group(1) in ABBREVIATIONS or re.fullmatch(r"[A-ZÀ-Þ]", before.group(1))):
            continue
        pieces.append(paragraph[start:match.end()].strip())
        start = match.end()
    rest = paragraph[start:].strip()
    if rest:
        pieces.append(rest)
    return pieces


def excerpt(paragraphs: list[str], low: int = EXCERPT_MIN, high: int = EXCERPT_MAX) -> list[str]:
    """The first paragraphs, cut at the end of a sentence, about low to high signs.

    Whole paragraphs while they fit; then the sentences of the next one while they
    fit. A single first sentence longer than ``high`` is kept whole: never cut inside one.
    The excerpt always ends a sentence.
    """
    kept: list[str] = []
    size = 0
    index = 0
    for index, paragraph in enumerate(paragraphs):
        if size >= low:
            break
        if size + len(paragraph) <= high:
            kept.append(paragraph)
            size += len(paragraph) + 1
            index += 1
            continue
        sentences: list[str] = []
        for sentence in _sentences(paragraph):
            if size >= low or (size + len(sentence) > high and (kept or sentences)):
                break
            sentences.append(sentence)
            size += len(sentence) + 1
        if sentences:
            kept.append(" ".join(sentences))
        index = len(paragraphs)  # a paragraph cut in the middle is the last one
        break
    # A list (« marquée par : », « – la fermeture…, ») ends only with its last item:
    # take whole paragraphs up to HARD_MAX, else go back to the last end of sentence.
    rest = iter(paragraphs[index:])
    while kept and not TERMINAL.search(kept[-1]):
        following = next(rest, None)
        if following is None or size + len(following) > HARD_MAX:
            break
        kept.append(following)
        size += len(following) + 1
    while kept and not TERMINAL.search(kept[-1]):
        kept.pop()
    return kept


# ---------- Which document, at which address ----------

def _acts(node: object) -> Iterator[dict]:
    """Every act of a dossier, in document order (the order of the procedure)."""
    if isinstance(node, list):
        for item in node:
            yield from _acts(item)
    elif isinstance(node, dict):
        if "codeActe" in node:
            yield node
        for value in node.values():
            if isinstance(value, (dict, list)):
                yield from _acts(value)


def deposit_document(raw: dict) -> str | None:
    """The uid of the first text deposited in the dossier, whatever the chamber."""
    for item in _acts(raw.get("actesLegislatifs")):
        if str(item.get("codeActe", "")).endswith("-DEPOT") and item.get("texteAssocie"):
            return str(item["texteAssocie"])
    return None


def debated_in_assembly(raw: dict) -> bool:
    """A sitting of the Assemblée on the text: the dossiers that have a text page."""
    return any(
        "DEBATS" in code and (code.startswith("AN") or code.startswith("CMP-DEBATS-AN"))
        for code in (str(item.get("codeActe", "")) for item in _acts(raw.get("actesLegislatifs")))
    )


def selected_dossiers(dossiers: Iterable[dict]) -> list[dict]:
    return [raw for raw in dossiers if debated_in_assembly(raw) and deposit_document(raw)]


def motive_source(document: dict) -> tuple[str, str] | None:
    """(address of the exposé, "government" or "author") for a deposited text, or None."""
    uid = str(document.get("uid") or "")
    kind = uid[:4]
    if kind not in KINDS:
        return None
    author = KINDS[kind]
    if uid[4:6] == "AN":
        return ASSEMBLY_URL.format(uid=uid), author
    if uid[4:6] != "SN" or kind not in SENATE_KINDS:
        return None
    deposit = str(((document.get("cycleDeVie") or {}).get("chrono") or {}).get("dateDepot") or "")[:10]
    number = str((document.get("notice") or {}).get("numNotice") or "")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", deposit) or not number.isdigit():
        return None
    year, month = int(deposit[:4]), int(deposit[5:7])
    session = (year if month >= 10 else year - 1) % 100  # a session opens on the first of October
    return SENATE_URL.format(kind=SENATE_KINDS[kind], session=session, number=int(number)), author


# ---------- The download ----------

USER_AGENT = "Hemiscope-data-refresh/1.0"
# Between two pages: about 450 pages a run, a few minutes, light on both sites.
PAUSE = 0.2


def fetch_page(url: str, attempts: int = 3, timeout: float = 30.0) -> str | None:
    """The page as text, or None when it does not exist or cannot be read (a warning, never a failure)."""
    for attempt in range(1, attempts + 1):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return response.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            if exc.code == 404 or (400 <= exc.code < 500 and exc.code not in (408, 429)):
                return None
            error: Exception = exc
        except OSError as exc:
            error = exc
        if attempt < attempts:
            time.sleep(2 ** attempt)
    print(f"[warning] exposé des motifs not read: {url} ({error})", file=sys.stderr, flush=True)
    return None


def _load(path: Path, key: str) -> dict:
    with path.open(encoding="utf-8") as handle:
        return json.load(handle).get(key) or {}


def collect_motives(dossiers_dir: Path, out: Path, fetch: Callable[[str], str | None] = fetch_page, pause: float = 0.0) -> int:
    """Read the exposé of every dossier debated in the Assemblée into ``out`` (JSON lines); returns the count."""
    folder = dossiers_dir / "json" / "dossierParlementaire"
    dossiers = [_load(path, "dossierParlementaire") for path in sorted(folder.glob("*.json"))] if folder.is_dir() else []
    rows = []
    for raw in selected_dossiers(dossiers):
        uid = deposit_document(raw)
        path = dossiers_dir / "json" / "document" / f"{uid}.json"
        source = motive_source(_load(path, "document")) if path.is_file() else None
        if source is None:
            continue
        url, author = source
        html = fetch(url)
        if pause:
            time.sleep(pause)
        paragraphs = motive_paragraphs(html) if html else []
        if paragraphs:
            rows.append({"dossier": raw["uid"], "document": uid, "author": author, "url": url, "paragraphs": paragraphs})
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".part")
    with tmp.open("w", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")
    tmp.replace(out)
    return len(rows)


# ---------- The file between the download and the database ----------

def read_motives(path: Path | None) -> list[tuple[str, str, str, str, str]]:
    """Rows of the dossier_motives table: (dossier, document, author, url, excerpt as JSON paragraphs)."""
    if path is None or not path.is_file():
        return []
    rows = []
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            if not line.strip():
                continue
            item = json.loads(line)
            paragraphs = excerpt(item.get("paragraphs") or [])
            if paragraphs:
                rows.append((item["dossier"], item["document"], item["author"], item["url"], json.dumps(paragraphs, ensure_ascii=False)))
    return rows
