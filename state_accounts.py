"""Missions of the State budget and the charges the State booked for each, year by year.

Source: "Données de comptabilité générale de l'État sur dix ans" (DGFiP, Licence Ouverte 2.0),
dataset `balances_des_comptes_etat` on data.economie.gouv.fr. The collection script asks the API for
sums by mission and year (`scripts/collect_state_accounts.py`); this module only reads what it wrote.

Codes. The accounts write a mission "M" + the two letters the Assemblée nationale gives in
`missionVisee` (`TA` there, `MTA` here). Three-digit codes (`903`, `915`...) are special accounts
and annexed budgets: they stay in the data and `is_outside_general_budget` tells them apart.
A code that changes from one budget to the next goes in `court/missions_alias.csv`
(`code_ancien`, `code_nouveau`, written in two letters), so the mission keeps one page.

The charges are accounting charges (what the State consumed in the year). They are neither the
credits Parliament voted nor payment credits: the page never sets them next to an amendment's euros.
No judgement and no ranking is made here: it is addition and quoting.
"""

from __future__ import annotations

import csv
import gzip
import json
import re
import unicodedata
from collections import defaultdict
from collections.abc import Iterable, Sequence
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import NamedTuple


DEFAULT_ALIASES = Path(__file__).resolve().parent / "court" / "missions_alias.csv"
DEFAULT_PLAIN = Path(__file__).resolve().parent / "court" / "missions_plain.csv"
CHARGES = "Charges"


class Mission(NamedTuple):
    """`purpose` is the official presentation text (`texte_1`) of the latest year that has one.

    `general_budget` is 1 for a mission of the general budget (état B), 0 for a special account or an
    annexed budget; `plain` is its short phrase of `court/missions_plain.csv` ("" when it has none).
    """

    code: str
    label: str
    slug: str
    purpose: str
    purpose_year: int
    general_budget: int = 0
    plain: str = ""


class MissionCharge(NamedTuple):
    code: str
    year: int
    charges: int


def mission_code(amendment_code: str) -> str:
    """The accounts code of an amendment's two-letter mission code: `TA` gives `MTA`."""
    code = (amendment_code or "").strip().upper()
    return f"M{code}" if code else ""


def fold(text: str) -> str:
    """Lowercase, no accent, single spaces: how labels are compared."""
    text = unicodedata.normalize("NFKD", (text or "").replace("œ", "oe").replace("Œ", "OE"))
    text = "".join(char for char in text if not unicodedata.combining(char))
    return " ".join(re.sub(r"[^a-z0-9]+", " ", text.lower()).split())


def mission_slug(label: str) -> str:
    """ASCII, lowercase, hyphens: `Écologie, développement` gives `ecologie-developpement`."""
    return fold(label).replace(" ", "-")


def is_outside_general_budget(code: str) -> bool:
    """Three-digit codes are special accounts and annexed budgets, not an état B mission."""
    return code.isdigit()


def load_aliases(path: Path = DEFAULT_ALIASES) -> dict[str, str]:
    """Accounts code of a mission that changed code, mapped to its current accounts code."""
    if not path.is_file():
        return {}
    with path.open(encoding="utf-8", newline="") as handle:
        return {
            mission_code(row["code_ancien"]): mission_code(row["code_nouveau"])
            for row in csv.DictReader(handle)
            if row.get("code_ancien") and row.get("code_nouveau")
        }


def load_plain(path: Path = DEFAULT_PLAIN) -> dict[str, str]:
    """`court/missions_plain.csv`: the two-letter mission code and one plain phrase about what its money pays for."""
    if not path.is_file():
        return {}
    with path.open(encoding="utf-8", newline="") as handle:
        return {row["code"]: row["plain"] for row in csv.DictReader(handle) if row.get("code") and row.get("plain")}


def year_of(value: object) -> int:
    """`2024`, `2024.0` and `2024-01-01T00:00:00+00:00` all give 2024."""
    return int(str(value)[:4]) if isinstance(value, str) else int(value)  # type: ignore[arg-type]


def _amount(raw: dict) -> Decimal | None:
    value = raw.get("sum(balance_sortie)", raw.get("balance_sortie"))
    return None if value is None else Decimal(str(value))


SPECIAL_ACCOUNT_RE = re.compile(r"^M[XYZ][A-Z]$")


def aggregate(
    rows: Iterable[dict],
    aliases: dict[str, str] | None = None,
    general_labels: dict[str, str] | None = None,
    plain: dict[str, str] | None = None,
) -> tuple[list[Mission], list[MissionCharge]]:
    """Missions (latest label and purpose) and the charges of each mission and year.

    `general_labels` maps the accounts code of each general-budget mission of the latest finance bill
    to its label there (with accents); those codes are the general-budget missions and take that
    label. Without it the codes of `plain` (two letters, `court/missions_plain.csv`) say which
    missions belong to the general budget; without both, a code that is not digits and not `MX*`,
    `MY*`, `MZ*` does. `plain` also fills `Mission.plain`.

    A row is an aggregate of the API: `annee`, `mission`, `libellemission`, `categorie` and
    `sum(balance_sortie)`, or a row carrying the official text `texte_1`. Only the `Charges`
    category adds up. A row without a mission code is left out.
    """
    aliases = aliases or {}
    plain_by_code = {mission_code(code): phrase for code, phrase in (plain or {}).items()}
    if general_labels:
        general_codes = {aliases.get(code, code) for code in general_labels}
        better = {aliases.get(code, code): label for code, label in general_labels.items() if label}
    elif plain_by_code:
        general_codes, better = {aliases.get(code, code) for code in plain_by_code}, {}
    else:
        general_codes, better = None, {}
    totals: dict[tuple[str, int], Decimal] = defaultdict(Decimal)
    labels: dict[str, dict[int, str]] = defaultdict(dict)
    purposes: dict[str, dict[int, str]] = defaultdict(dict)
    for raw in rows:
        code = (raw.get("mission") or "").strip()
        if not code or raw.get("annee") is None:
            continue
        code = aliases.get(code, code)
        year = year_of(raw["annee"])
        label = " ".join((raw.get("libellemission") or "").split())
        if label:
            labels[code][year] = label
        purpose = " ".join((raw.get("texte_1") or "").split())
        if purpose:
            purposes[code][year] = purpose
        amount = _amount(raw)
        if raw.get("categorie") == CHARGES and amount is not None:
            totals[(code, year)] += amount
            labels[code].setdefault(year, "")
    missions: list[Mission] = []
    taken: set[str] = set()
    for code in sorted(set(labels) | set(purposes)):
        named = {year: label for year, label in labels[code].items() if label}
        label = better.get(code) or (named[max(named)] if named else code)
        slug = mission_slug(label) or code.lower()
        if slug in taken:
            slug = f"{slug}-{code.lower()}"
        taken.add(slug)
        if purposes[code]:
            purpose_year = max(purposes[code])
            purpose = purposes[code][purpose_year]
        else:
            purpose_year = max(labels[code]) if labels[code] else 0
            purpose = ""
        if general_codes is None:
            general = not is_outside_general_budget(code) and not SPECIAL_ACCOUNT_RE.match(code)
        else:
            general = code in general_codes
        missions.append(Mission(code, label, slug, purpose, purpose_year, int(general), plain_by_code.get(code, "")))
    charges = [
        MissionCharge(code, year, int(total.to_integral_value(rounding=ROUND_HALF_UP)))
        for (code, year), total in sorted(totals.items())
    ]
    return missions, charges


def amendment_slugs(
    codes: Iterable[str], missions: Sequence[Mission], aliases: dict[str, str] | None = None
) -> tuple[dict[str, str], list[str]]:
    """Slug of the mission of each two-letter amendment code, and the codes that match no mission.

    An empty code means the amendment names no mission: it is neither mapped nor reported.
    """
    aliases = aliases or {}
    by_code = {mission.code: mission.slug for mission in missions}
    slugs: dict[str, str] = {}
    unknown: set[str] = set()
    for code in set(codes):
        if not code:
            continue
        accounts = mission_code(code)
        slug = by_code.get(aliases.get(accounts, accounts))
        if slug:
            slugs[code] = slug
        else:
            unknown.add(code)
    return slugs, sorted(unknown)


def read_dump(path: Path) -> dict[str, list[dict]]:
    """Rows of the file `scripts/collect_state_accounts.py` wrote, grouped by their `source`.

    One JSON object per line, gzip compressed. A missing file gives no rows.
    """
    rows: dict[str, list[dict]] = defaultdict(list)
    if not path.is_file():
        return {}
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if line:
                item = json.loads(line)
                rows[item.pop("source")].append(item)
    return dict(rows)
