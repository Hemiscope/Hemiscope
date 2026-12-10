#!/usr/bin/env python3
"""Collect the State's accounts and performance data from data.economie.gouv.fr.

Writes one gzip file of JSON lines (default `data/raw/state/state-accounts.jsonl.gz`), each line
carrying a `source`: read back by `state_accounts.read_dump` and `build_analytics_db.py --state-accounts`.

- `balances`: charges per year, mission and category, summed by the API (dataset
  `balances_des_comptes_etat`, Direction générale des Finances publiques, Licence Ouverte 2.0) rather than
  the 500,000 lines of the accounts.
- `purposes`: the official presentation text (`texte_1`) of each mission and year.
- `performance`: the indicators of the annual performance projects and reports (direction du Budget,
  Licence Ouverte 2.0): the dataset up to the sub-indicator level (2022 to 2024) and the RAP 2025
  dataset, whose rows are given the shape of the first one (`state_performance.normalize_rap_row`).

Everything comes from one `exports/json` request per dataset: no paging, so no row is missed or
repeated. The file is only replaced when every source answered with a plausible number of rows.
Standard library only. The weekly workflow publishes this file next to the Cour des comptes notes.
"""

from __future__ import annotations

import argparse
import gzip
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from state_performance import normalize_rap_row  # noqa: E402


API = "https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets"
USER_AGENT = "Hemiscope-data-refresh/1.0"
DEFAULT_OUT = Path("data/raw/state/state-accounts.jsonl.gz")
ACCOUNTS = "balances_des_comptes_etat"
PERFORMANCE = "performance-execution-et-atteinte-de-la-cible-du-budget-de-l-etat-jusqu-au-niveau-sous-indicateur"
PERFORMANCE_RAP = "performance-de-la-depense-rap-2025"
PERFORMANCE_FIELDS = (
    "annee,mission,code_programme,code_externe_objectif,libelle_objectif,libelle_indicateur,"
    "libelle_sous_indicateur,unite,cible,execution,atteinte_de_la_cible"
)
# Rows below which a source is considered broken (measured on 2026-12-10: 552, 71, 6338 and 2140).
MINIMUM_ROWS = {"balances": 100, "purposes": 50, "performance": 1000}
ATTEMPTS = 6

Fetch = Callable[[str], list[dict]]


def export_url(dataset: str, **params: str) -> str:
    return f"{API}/{dataset}/exports/json?" + urllib.parse.urlencode(params)


def fetch_json(url: str, attempts: int = ATTEMPTS, pause: float = 4.0) -> list[dict]:
    """The rows of an export. The portal drops connections now and then: retry with a growing pause."""
    for attempt in range(1, attempts + 1):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=180) as response:
                rows = json.load(response)
            if not isinstance(rows, list):
                raise ValueError(f"expected a list of rows, got {type(rows).__name__}")
            return rows
        except (urllib.error.URLError, OSError, ValueError) as error:
            if attempt == attempts:
                raise SystemExit(f"Giving up on {url}: {error}")
            print(f"[retry {attempt}/{attempts}] {error}", file=sys.stderr)
            time.sleep(pause * attempt)
    raise AssertionError("unreachable")


def collect(fetch: Fetch = fetch_json) -> dict[str, list[dict]]:
    """Rows of each source, ready to be written."""
    balances = fetch(export_url(
        ACCOUNTS,
        select="annee,mission,libellemission,categorie,sum(balance_sortie) as balance_sortie",
        group_by="annee,mission,libellemission,categorie",
        where="categorie='Charges'",
    ))
    purposes = fetch(export_url(
        ACCOUNTS,
        select="annee,mission,libellemission,texte_1",
        group_by="annee,mission,libellemission,texte_1",
        where="texte_1 is not null",
    ))
    performance = [
        *fetch(export_url(PERFORMANCE, select=PERFORMANCE_FIELDS)),
        *(normalize_rap_row(raw) for raw in fetch(export_url(PERFORMANCE_RAP))),
    ]
    return {"balances": balances, "purposes": purposes, "performance": performance}


def write(rows: dict[str, list[dict]], out: Path) -> int:
    """Write the file next to its final name, check it, then replace the old one. Returns the line count."""
    for source, minimum in MINIMUM_ROWS.items():
        if len(rows.get(source, [])) < minimum:
            raise SystemExit(f"{source}: {len(rows.get(source, []))} rows, expected at least {minimum}; {out} left as it was")
    out.parent.mkdir(parents=True, exist_ok=True)
    part = out.with_name(out.name + ".part")
    lines = 0
    with gzip.open(part, "wt", encoding="utf-8") as handle:
        for source, items in rows.items():
            for item in items:
                handle.write(json.dumps({"source": source, **item}, ensure_ascii=False, separators=(",", ":")) + "\n")
                lines += 1
    with gzip.open(part, "rt", encoding="utf-8") as handle:
        if sum(1 for _ in handle) != lines:
            raise SystemExit(f"{part} is incomplete")
    part.replace(out)
    return lines


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()
    rows = collect()
    lines = write(rows, args.out)
    counts = ", ".join(f"{len(items)} {source}" for source, items in rows.items())
    print(f"Wrote {args.out}: {lines} lines ({counts})")


if __name__ == "__main__":
    main()
