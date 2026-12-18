"""Petitions filed on the Assemblée nationale's official platform (roadmap case 10, decision D-061).

Source: the weekly survey data.gouv.fr (DINUM) makes of petitions.assemblee-nationale.fr,
Licence Ouverte 2.0 (scripts/download_open_data.py, dataset ``petitions``). Each row keeps
the link to the official page of its petition.

What is kept, the same way for every petition:

- only the petitions of the current legislature (an older one carries its legislature or
  the ``archivee`` status), filed with a permanent committee, whose link points to the
  official platform;
- the title, the filing date, the number of signatures, the committee and the link.
  Never the text of the petition nor its author (a private person; the file has no author
  anyway), and not the status: the survey reads it from the page layout and misses
  « acceptée » (petition i-3014 shows « ouverte » in the file).

The committee is the Assemblée's own filing: it ties a petition to the domain of that
committee (themes/lexicon.json), never to a theme or a text by its words.

A title listed in petitions/masked.txt (a person named in it asked for it, or it imputes a
fact to a named person) is replaced by MASKED_TITLE; its other fields and link stay.
"""

from __future__ import annotations

import csv
import re
from pathlib import Path

PLATFORM_URL = "https://petitions.assemblee-nationale.fr/initiatives/i-"
MASKED_TITLE = "Titre non reproduit sur Hemiscope. Voir la page officielle."
DEFAULT_MASKED = Path(__file__).resolve().parent / "petitions" / "masked.txt"
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def load_masked(path: Path = DEFAULT_MASKED) -> set[int]:
    """Petition ids whose title is not reproduced: one per line, ``#`` starts a comment."""
    if not path.is_file():
        return set()
    ids = set()
    for line in path.read_text(encoding="utf-8").splitlines():
        value = line.split("#", 1)[0].strip()
        if value:
            ids.add(int(value))
    return ids


def committee_domain(committee: str, domains: list[dict]) -> str:
    """The domain whose committee name starts the official committee name, or ''."""
    for domain in domains:
        name = str(domain.get("committee") or "")
        if name and committee.startswith(name):
            return str(domain["id"])
    return ""


def load_petitions(path: Path, domains: list[dict], masked: set[int] | frozenset[int] = frozenset()) -> list[dict]:
    """The petitions of the current legislature filed with a committee, as stored in analytics.sqlite."""
    rows = []
    with path.open(encoding="utf-8", newline="") as handle:
        for raw in csv.DictReader(handle, delimiter=";"):
            if (raw.get("legislature") or "").strip() or raw.get("statut") == "archivee":
                continue
            identifier = (raw.get("identifiant") or "").strip()
            url = (raw.get("url") or "").strip()
            committee = (raw.get("commission") or "").strip()
            filed_on = (raw.get("date_publication") or "").strip()
            title = " ".join((raw.get("titre") or "").split())
            if not identifier.isdigit() or url != f"{PLATFORM_URL}{identifier}" or not DATE_RE.match(filed_on) or not title:
                continue
            domain = committee_domain(committee, domains)
            if not domain:
                continue
            pid = int(identifier)
            rows.append({
                "id": pid,
                "title": MASKED_TITLE if pid in masked else title,
                "filed_on": filed_on,
                "signatures": int(float(raw.get("nb_votes") or 0)),
                "committee": committee,
                "domain": domain,
                "url": url,
            })
    return rows
