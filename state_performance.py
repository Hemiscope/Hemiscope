"""The objectives the State sets itself for each mission, and what it says it reached.

Sources (direction du Budget, Licence Ouverte 2.0, data.economie.gouv.fr):
- "Performance : exécution et atteinte de la cible du budget de l'État jusqu'au niveau
  sous-indicateur" (2022 to 2024): the indicators of the annual performance projects (PAP) and what
  the annual reports (RAP) declare. A row names its mission by label only.
- "Performance de la dépense (RAP) 2025": same indicators for 2025, with the two-letter mission code.
  `normalize_rap_row` gives its rows the shape of the first dataset.

Hemiscope relays the administration's own figures and its own status label. It computes no success
rate and compares no mission with another.

Status, from `atteinte_de_la_cible`: `cible atteinte` is `reached`, `amélioration` is `improved`,
`absence amélioration` is `not_improved`; `donnée non renseignée`, `donnée non retenue` and an empty
label are `missing`. A row without a result (`execution`) is `missing` whatever its label says: a
target is never shown as reached when no result is published.

A row attaches to its mission by code when it has one, else by label (ignoring accents, case and
spacing), else by the mission objective code (`MDA-2` for mission `MDA`). A label that only an older
budget used ("Travail et emploi") is learned from the rows of the same file whose objective code
names the mission, so the programme rows under that label attach too. A row that matches none is
left out and `unmatched_labels` lists its label.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from typing import NamedTuple

from state_accounts import Mission, fold, mission_code, year_of


STATUS_BY_LABEL = {
    "cible atteinte": "reached",
    "amélioration": "improved",
    "absence amélioration": "not_improved",
    "donnée non renseignée": "missing",
    "donnée non retenue": "missing",
}
MISSION_OBJECTIVE_RE = re.compile(r"^(M[A-Z]{2})-")
RAP_RESULT_RE = re.compile(r"^atteinte_de_la_cible_(\d{4})$")


class Indicator(NamedTuple):
    mission_code: str
    year: int
    programme: str
    objective: str
    indicator: str
    sub_indicator: str
    unit: str
    target: float | None
    actual: float | None
    status: str


def status_of(label: str | None, actual: float | None) -> str:
    """`reached`, `improved`, `not_improved` or `missing`."""
    if actual is None:
        return "missing"
    return STATUS_BY_LABEL.get((label or "").strip(), "missing")


def to_number(value: object) -> float | None:
    """A number from a float, or from text such as `25 000 000` or `80,9`; None when it is not one."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = re.sub(r"[\s  ]", "", str(value)).replace(",", ".")
    try:
        return float(text)
    except ValueError:
        return None


def clean(text: object) -> str:
    return " ".join(str(text or "").replace("_x000D_", " ").split())


def normalize_rap_row(raw: dict) -> dict:
    """A row of the RAP dataset in the shape of the historic one, for the year it reports."""
    years = [int(match.group(1)) for key in raw if (match := RAP_RESULT_RE.match(key))]
    year = max(years)
    return {
        "annee": year,
        "code_mission": raw.get("code_mission"),
        "mission": raw.get("mission"),
        "code_programme": raw.get("code_programme"),
        "code_externe_objectif": raw.get("code_externe_objectif"),
        "libelle_objectif": raw.get("libelle_objectif"),
        "libelle_indicateur": raw.get("libelle_indicateur"),
        "libelle_sous_indicateur": raw.get("libelle_sous_indicateur"),
        "unite": raw.get("unite"),
        "cible": to_number(raw.get(f"{year}_cible")),
        "execution": to_number(raw.get(f"exec_{year}")),
        "atteinte_de_la_cible": raw.get(f"atteinte_de_la_cible_{year}"),
    }


class _Resolver:
    def __init__(self, rows: Sequence[dict], missions: Sequence[Mission], aliases: dict[str, str] | None) -> None:
        self.codes = {mission.code for mission in missions}
        self.by_label = {fold(mission.label): mission.code for mission in missions}
        self.aliases = aliases or {}
        learned: dict[str, str] = {}
        for raw in rows:
            match = MISSION_OBJECTIVE_RE.match(raw.get("code_externe_objectif") or "")
            code = self.aliases.get(match.group(1), match.group(1)) if match else ""
            label = fold(raw.get("mission") or "")
            if code in self.codes and label and label not in self.by_label:
                learned.setdefault(label, code)
        self.by_label.update(learned)

    def code_of(self, raw: dict) -> str:
        if raw.get("code_mission"):
            candidates = [mission_code(raw["code_mission"])]
        else:
            candidates = [self.by_label.get(fold(raw.get("mission") or ""), "")]
            match = MISSION_OBJECTIVE_RE.match(raw.get("code_externe_objectif") or "")
            if match:
                candidates.append(match.group(1))
        for candidate in candidates:
            candidate = self.aliases.get(candidate, candidate)
            if candidate in self.codes:
                return candidate
        return ""


def indicators(
    rows: Iterable[dict], missions: Sequence[Mission], aliases: dict[str, str] | None = None
) -> list[Indicator]:
    """One indicator per row that attaches to a mission, in the order of the rows."""
    rows = list(rows)
    resolver = _Resolver(rows, missions, aliases)
    found: list[Indicator] = []
    for raw in rows:
        code = resolver.code_of(raw)
        if not code or raw.get("annee") is None:
            continue
        actual = to_number(raw.get("execution"))
        programme = raw.get("code_programme")
        found.append(Indicator(
            code,
            year_of(raw["annee"]),
            "" if programme in (None, "") else str(int(float(programme))),
            clean(raw.get("libelle_objectif")),
            clean(raw.get("libelle_indicateur")),
            clean(raw.get("libelle_sous_indicateur")),
            clean(raw.get("unite")),
            to_number(raw.get("cible")),
            actual,
            status_of(raw.get("atteinte_de_la_cible"), actual),
        ))
    return found


def unmatched_labels(
    rows: Iterable[dict], missions: Sequence[Mission], aliases: dict[str, str] | None = None
) -> list[str]:
    """Mission labels of the rows that attach to no mission, sorted, each once."""
    rows = list(rows)
    resolver = _Resolver(rows, missions, aliases)
    return sorted({
        clean(raw.get("mission")) or clean(raw.get("code_mission"))
        for raw in rows
        if not resolver.code_of(raw)
    })
