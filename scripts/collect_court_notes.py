#!/usr/bin/env python3
"""Collect the Cour des comptes' budget notes and their recommendations from www.ccomptes.fr.

Writes one gzip file of JSON lines (default `data/raw/court/court-notes.jsonl.gz`), one line per note:
`{"id", "title", "kind", "exercise", "published_on", "mission_label", "page_url", "pdf_url",
"recommendations": [{"number", "text", "page"}]}`. `mission_label` is the mission as the Cour prints it:
`build_analytics_db.py --court-notes` ties it to a mission page.

Which pages: the publication pages of the annual report on the State budget (which also lists the notes of each
mission), of the certification of the State's accounts and of the report on public finances, exercises 2023
and later; they are found in the site's publications sitemap (`--seed URL` names pages instead).

Polite: one request at a time, a pause between requests, a User-Agent naming the project, and no address
with a query string (robots.txt of ccomptes.fr forbids them: the site's search and listings). Incremental:
a note already in the previous file, with the same PDF address, is not downloaded again. The file is only
replaced when it holds notes. Reading PDFs needs pypdf (`uv sync --extra court`); the rest is standard library.
The weekly workflow publishes the file next to the State accounts.
"""

from __future__ import annotations

import argparse
import gzip
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from collections.abc import Callable
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from court_notes import extract_recommendations, legal_terms, mission_key, parse_listing, read_pdf_pages, seed_urls  # noqa: E402

SITE = "https://www.ccomptes.fr"
SITEMAP = f"{SITE}/sitemap_publication/sitemap.xml"
LEGAL_NOTICE = f"{SITE}/fr/mentions-legales"
USER_AGENT = "Hemiscope (+https://hemiscope.fr)"
DEFAULT_OUT = Path("data/raw/court/court-notes.jsonl.gz")
PAUSE = 2.0
ATTEMPTS = 4

Get = Callable[[str], bytes]
GetPdf = Callable[[str], tuple[str, list[str]]]


def polite_get(url: str, pause: float = PAUSE, attempts: int = ATTEMPTS, timeout: int = 180) -> bytes:
    """One request after a pause, retried with a growing pause when the site is slow or drops the connection."""
    if "?" in url:
        raise ValueError(f"robots.txt of ccomptes.fr forbids addresses with a query string: {url}")
    for attempt in range(1, attempts + 1):
        time.sleep(pause * attempt)
        try:
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=timeout) as response:
                if "?" in response.geturl():
                    raise ValueError(f"redirected to an address with a query string, which robots.txt forbids: {response.geturl()}")
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code in (403, 404, 410) or attempt == attempts:
                raise
            print(f"[retry {attempt}/{attempts}] {url}: {error}", file=sys.stderr)
        except (urllib.error.URLError, OSError) as error:
            if attempt == attempts:
                raise
            print(f"[retry {attempt}/{attempts}] {url}: {error}", file=sys.stderr)
    raise AssertionError("unreachable")


PDF_LINK = re.compile(r'href="([^"]+\.pdf)"', re.I)


def pdf_link(page: str, base: str) -> str:
    """The note's PDF on a document page: the link under /sites/default/files/ (where the site keeps its files).
    Several different candidates are ambiguous and fail, so the previous line of the note is kept."""
    links = {urllib.parse.urljoin(base, href) for href in PDF_LINK.findall(page)}
    stored = {link for link in links if urllib.parse.urlparse(link).path.startswith("/sites/default/files/")}
    candidates = stored or links
    if len(candidates) != 1:
        raise ValueError(f"{len(candidates)} PDF links at {base}: " + ("none" if not candidates else "ambiguous"))
    return candidates.pop()


def fetch_pdf(url: str, get: Get) -> tuple[str, list[str]]:
    """The final address and the page texts of a note. The notes of 2023 are listed by the address of a
    document page (`/fr/documents/N`), which holds the link to the PDF: one more request."""
    data = get(url)
    if not data.startswith(b"%PDF"):
        url = pdf_link(data.decode("utf-8", errors="replace"), url)
        if not url.startswith(SITE + "/"):
            raise ValueError(f"PDF outside ccomptes.fr: {url}")
        data = get(url)
        if not data.startswith(b"%PDF"):
            raise ValueError(f"not a PDF: {url}")
    return url, read_pdf_pages(data)


def same_document(old_url: str, listed_url: str) -> bool:
    """A document page keeps its number for good, so it says nothing more; a file address must be the same."""
    return old_url == listed_url or urllib.parse.urlparse(listed_url).path.startswith("/fr/documents/")


def collect(
    seeds: list[str],
    get: Get,
    get_pdf: GetPdf,
    previous: list[dict],
    limit: int | None = None,
    min_exercise: int = 2023,
    log: Callable[[str], None] = print,
) -> list[dict]:
    """The notes of the seed pages. A note of `previous` with the same PDF address is kept as it is; at most
    `limit` PDFs are downloaded; a page or a PDF that fails leaves the previous line in place."""
    known = {item["id"]: item for item in previous}
    notes: dict[str, dict] = {}
    failed_pages: set[str] = set()
    downloaded = 0
    for seed in seeds:
        try:
            refs = parse_listing(get(seed).decode("utf-8"), seed)
        except (OSError, ValueError) as error:
            log(f"Page skipped, previous lines kept: {seed}: {error}")
            failed_pages.add(seed)
            continue
        for ref in refs:
            if ref.exercise < min_exercise or ref.id in notes:
                continue
            old = known.get(ref.id)
            if old and same_document(old["pdf_url"], ref.pdf_url):
                notes[ref.id] = {**old, "title": ref.title, "published_on": ref.published_on, "page_url": ref.page_url}
                continue
            line = None
            if limit is None or downloaded < limit:
                downloaded += 1
                try:
                    pdf_url, pages = get_pdf(ref.pdf_url)
                    line = {
                        "id": ref.id, "title": ref.title, "kind": ref.kind, "exercise": ref.exercise,
                        "published_on": ref.published_on, "mission_label": ref.mission_label, "page_url": ref.page_url,
                        "pdf_url": pdf_url,
                        "recommendations": [item._asdict() for item in extract_recommendations(pages)],
                    }
                except (OSError, ValueError) as error:
                    log(f"PDF skipped: {ref.pdf_url}: {error}")
            if line is not None:
                notes[ref.id] = line
            elif old:
                notes[ref.id] = old
    for item in previous:
        if item["id"] not in notes and item["page_url"] in failed_pages:
            notes[item["id"]] = item
    return list(notes.values())


def sort_notes(notes: list[dict]) -> list[dict]:
    return sorted(notes, key=lambda item: (-item["exercise"], item["kind"], item["id"]))


def read_previous(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def write(notes: list[dict], out: Path) -> int:
    """Write the file next to its final name, check it, then replace the old one. Returns the line count."""
    if not notes:
        raise SystemExit(f"No note collected; {out} left as it was")
    out.parent.mkdir(parents=True, exist_ok=True)
    part = out.with_name(out.name + ".part")
    ordered = sort_notes(notes)
    with gzip.open(part, "wt", encoding="utf-8") as handle:
        for item in ordered:
            handle.write(json.dumps(item, ensure_ascii=False, separators=(",", ":")) + "\n")
    with gzip.open(part, "rt", encoding="utf-8") as handle:
        if sum(1 for _ in handle) != len(ordered):
            raise SystemExit(f"{part} is incomplete")
    part.replace(out)
    return len(ordered)


def summary(notes: list[dict], terms: str = "") -> str:
    """Markdown for the job summary: notes per exercise, missions without a note in the latest exercise, reuse terms."""
    per_exercise: dict[int, list[int]] = defaultdict(lambda: [0, 0, 0])
    labels: dict[int, dict[str, str]] = defaultdict(dict)
    for item in notes:
        row = per_exercise[item["exercise"]]
        if item["kind"] == "note_execution":
            row[0] += 1
            labels[item["exercise"]][mission_key(item["mission_label"])] = item["mission_label"]
        else:
            row[1] += 1
        row[2] += len(item.get("recommendations", []))
    lines = ["## Cour des comptes notes", "", "| Exercise | Mission notes | Other notes | Recommendations |", "| --- | --- | --- | --- |"]
    for exercise in sorted(per_exercise, reverse=True):
        lines.append(f"| {exercise} | " + " | ".join(str(value) for value in per_exercise[exercise]) + " |")
    with_notes = [exercise for exercise in sorted(labels, reverse=True)]
    if with_notes:
        latest = with_notes[0]
        earlier = {key: label for exercise in with_notes[1:] for key, label in labels[exercise].items()}
        missing = sorted(label for key, label in earlier.items() if key not in labels[latest])
        lines += ["", f"Missions without a note in {latest} (one in an earlier exercise): " + (", ".join(missing) or "none")]
    if terms:
        lines += ["", "Reuse terms read on the legal notice of ccomptes.fr:", "", *(f"> {line}" for line in terms.splitlines())]
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--previous", type=Path, help="earlier file whose notes are not downloaded again (default: --out)")
    parser.add_argument("--seed", action="append", default=[], help="publication page to read (repeatable); default: the sitemap's")
    parser.add_argument("--min-exercise", type=int, default=2023)
    parser.add_argument("--limit", type=int, help="download at most this many PDFs")
    parser.add_argument("--pause", type=float, default=PAUSE, help="seconds before each request (grows when a request is retried)")
    parser.add_argument("--summary", type=Path, help="write a Markdown summary here (GITHUB_STEP_SUMMARY)")
    parser.add_argument("--legal", action="store_true", help="also read the reuse terms (always done on a first run)")
    args = parser.parse_args()

    def get(url: str) -> bytes:
        return polite_get(url, args.pause, timeout=300 if url == SITEMAP else 180)

    previous = read_previous(args.previous or args.out)
    seeds = args.seed
    if not seeds:
        seeds = seed_urls(get(SITEMAP).decode("utf-8"), args.min_exercise)
        print(f"{len(seeds)} publication pages in the sitemap")
    notes = collect(seeds, get, lambda url: fetch_pdf(url, get), previous, args.limit, args.min_exercise)
    if previous and args.limit is None and len(notes) < len(previous) // 2:
        raise SystemExit(f"{len(notes)} notes against {len(previous)} before: not replacing {args.out}")
    lines = write(notes, args.out)
    terms = legal_terms(get(LEGAL_NOTICE).decode("utf-8")) if args.legal or not previous else ""
    text = summary(notes, terms)
    print(text)
    if args.summary:
        with args.summary.open("a", encoding="utf-8") as handle:
            handle.write(text)
    print(f"Wrote {args.out}: {lines} notes")


if __name__ == "__main__":
    main()
