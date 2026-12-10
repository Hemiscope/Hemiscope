"""Credits of the State budget per mission: proposed (PLF), voted (LFI) and spent (executed).

Source: the data files of budget.gouv.fr, which blocks robots. The maintainer downloads them by hand
twice a year (October for the finance bill, April for the results bill) and puts them in a folder
(`--budget-sources` of build_analytics_db.py; on the `data` release they are assets named `budget-*`,
e.g. `budget-plrg-2025-donnees-ouvertes-v2.zip`, `budget-plf-2026-depenses-destination-nature.xls` and
`budget-lfi-2026-credits-votes.xls`).

- Results bill (PLRG), "Données chiffrées sous standard ouvert" ZIP: `Annexe1-Etat_CP-YYYY.csv` and
  `Annexe1-Etat_AE-YYYY.csv`, one row per programme and title, UTF-8, `;` separator, decimal comma.
  Column `LFI` is what Parliament voted; what was spent is `Depenses_constatees` (CP file) or
  `AE_Consommees` (AE file).
- Finance bill (PLF), "Dépenses du BG et des BA selon nomenclatures destination et nature": one row
  per action and title (`.xls`, or the same table saved as CSV). `AE PLF` and `CP PLF` are what the
  Government proposed. Only the general budget (`Type Mission` = `BG`) is read.
- Initial finance law (LFI), "Crédits AE et CP votés": the same nomenclature, one row per action and title, with
  the PLF, the amendments and what Parliament voted. Only the totals `AE (T2 + Hors T2) LFI YYYY` and
  `CP (T2 + Hors T2) LFI YYYY` are read (staff costs, title 2, and the other titles together), general budget only.

Mission. A PLF row carries the two-letter mission code; a results-bill row only has the mission label
and, at the end of `Programme`, the programme number (`... - 105`). The executed credits attach to a
mission code through that number and the programme map of the PLF. A programme the PLF no longer lists
(a closed one, such as the programmes of "Plan de relance") keeps its label, stays out and is reported by
`unmapped_programmes`. Codes are written like the accounts: `M` + two letters (`MEC`).

New files. `CREDIT_FILES` says which file name gives which year, kind and page of budget.gouv.fr: a new
drop only needs a new row. Reading an `.xls` needs `xlrd` (extra `court`); it is imported only then.

Amounts are in euros, rounded to the euro after the sum. AE are commitment authorisations, CP payment
credits; a stage with no AE file has ae = 0.
"""

from __future__ import annotations

import csv
import io
import re
import zipfile
from collections import defaultdict
from collections.abc import Iterable
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import NamedTuple

from state_accounts import mission_code


PLRG_2025 = "https://www.budget.gouv.fr/documentation/documents-budgetaires/exercice-2025/projet-loi-relatif-aux-resultats"
LFI_2026 = "https://www.budget.gouv.fr/documentation/documents-budgetaires-lois/exercice-2026/loi-finances-initiale-2026-lfi"
PLF_2026 = (
    "https://www.budget.gouv.fr/documentation/documents-budgetaires-lois/exercice-2026/"
    "projet-loi-finances-les/plf-2026-donnees-chiffrees"
)
GENERAL_BUDGET = "BG"
EXECUTED_COLUMN = {"CP": "Depenses_constatees", "AE": "AE_Consommees"}
PROGRAMME_NUMBER_RE = re.compile(r"-\s*(\d+)\s*$")


class CreditFile(NamedTuple):
    """A known file of budget.gouv.fr: its name, what it holds, the year it covers and where it comes from."""

    name: str  # regular expression matched against the whole file name
    kind: str  # exec_cp (results bill, payment credits), exec_ae (commitments), plf or lfi
    year: int
    url: str


CREDIT_FILES = (
    CreditFile(r"Annexe1-Etat_CP-2025\.csv", "exec_cp", 2025, PLRG_2025),
    CreditFile(r"Annexe1-Etat_AE-2025\.csv", "exec_ae", 2025, PLRG_2025),
    CreditFile(r"plf-2026-depenses-destination-nature\.(?:xls|csv)", "plf", 2026, PLF_2026),
    CreditFile(r"lfi-2026-credits-votes\.(?:xls|csv)", "lfi", 2026, LFI_2026),
)
STAGES_OF_KIND = {
    "exec_cp": ("lfi", "executed"), "exec_ae": ("lfi", "executed"), "plf": ("plf",), "lfi": ("lfi",),
}


class MissionCredit(NamedTuple):
    code: str
    year: int
    stage: str  # plf (proposed), lfi (voted) or executed (spent)
    ae: int
    cp: int


class BudgetSources(NamedTuple):
    exec_rows: list[dict]
    plf_rows: list[dict]
    recognised: list[str]
    ignored: list[str]


def source_url(year: int, stage: str) -> str:
    """The page of budget.gouv.fr of the file that holds this year and stage; "" when none is known.

    The LFI file comes before the results bill for the year it votes: listed last, it is searched first.
    """
    for known in reversed(CREDIT_FILES):
        if known.year == year and stage in STAGES_OF_KIND[known.kind]:
            return known.url
    return ""


def recognise(name: str) -> CreditFile | None:
    """The known file this name is. The `budget-` prefix of the release assets is not part of the name."""
    name = name.removeprefix("budget-")
    return next((known for known in CREDIT_FILES if re.fullmatch(known.name, name)), None)


def to_decimal(value: object) -> Decimal:
    """`2490055,52`, `1 234,5`, `12.5` and 12.5 are decimals; an empty cell is 0."""
    if value is None:
        return Decimal(0)
    if isinstance(value, (int, float)):
        return Decimal(str(value))
    text = re.sub(r"[\s  ]", "", str(value)).replace(",", ".")
    return Decimal(text) if text else Decimal(0)


def _rows_of_csv(text: str) -> list[dict]:
    first = text.splitlines()[0] if text else ""
    delimiter = ";" if first.count(";") >= first.count(",") else ","
    reader = csv.DictReader(io.StringIO(text, newline=""), delimiter=delimiter)
    # "AE  PLF" has two spaces in the official file: columns are compared with single spaces.
    return [{" ".join(key.split()): value for key, value in row.items() if key} for row in reader]


def _exec_rows(text: str, year: int, kind: str) -> list[dict]:
    return [dict(row, year=year, kind=kind) for row in _rows_of_csv(text)]


def read_exec_csv(path: Path, year: int, kind: str) -> list[dict]:
    """Rows of `Annexe1-Etat_CP-YYYY.csv` (kind "CP") or `Annexe1-Etat_AE-YYYY.csv` (kind "AE")."""
    return _exec_rows(path.read_text(encoding="utf-8-sig"), year, kind)


def _plf_rows(rows: Iterable[dict], year: int, stage: str = "plf") -> list[dict]:
    """General budget rows, tagged with the year and the stage (`plf` proposed, `lfi` voted) of the file."""
    return [
        dict(row, year=year, stage=stage) for row in rows if str(row.get("Type Mission", "")).strip() == GENERAL_BUDGET
    ]


def _amount_columns(stage: str, year: int) -> tuple[str, str]:
    """AE and CP columns of a finance bill (`plf`) or initial finance law (`lfi`) row, spaces single."""
    if stage == "lfi":
        return f"AE (T2 + Hors T2) LFI {year}", f"CP (T2 + Hors T2) LFI {year}"
    return "AE PLF", "CP PLF"


def _rows_of_xls(content: bytes) -> list[dict]:
    import xlrd  # extra "court": imported here so the core pipeline needs nothing more than the standard library

    sheet = xlrd.open_workbook(file_contents=content).sheet_by_index(0)
    header = [" ".join(str(cell).split()) for cell in sheet.row_values(0)]
    return [dict(zip(header, sheet.row_values(index))) for index in range(1, sheet.nrows)]


def _plf_from_bytes(name: str, content: bytes, year: int, stage: str = "plf") -> list[dict]:
    if name.lower().endswith(".xls"):
        return _plf_rows(_rows_of_xls(content), year, stage)
    return _plf_rows(_rows_of_csv(content.decode("utf-8-sig")), year, stage)


def read_plf(path: Path, year: int) -> list[dict]:
    """General budget rows of the PLF file (`.xls` or CSV), tagged with the year of the finance bill."""
    return _plf_from_bytes(path.name, path.read_bytes(), year)


def read_lfi(path: Path, year: int) -> list[dict]:
    """General budget rows of the LFI file "Crédits AE et CP votés" (`.xls` or CSV), tagged with its year."""
    return _plf_from_bytes(path.name, path.read_bytes(), year, "lfi")


def load_budget_sources(folder: Path) -> BudgetSources:
    """Read every file of `CREDIT_FILES` found in the folder, loose or inside a ZIP; other files are ignored."""
    exec_rows: list[dict] = []
    plf_rows: list[dict] = []
    recognised: list[str] = []
    ignored: list[str] = []

    def take(name: str, content_of) -> None:
        base = name.rsplit("/", 1)[-1]
        known = recognise(base)
        if known is None:
            ignored.append(base)
            return
        recognised.append(base)
        if known.kind in ("plf", "lfi"):
            plf_rows.extend(_plf_from_bytes(base, content_of(), known.year, known.kind))
        else:
            exec_rows.extend(
                _exec_rows(content_of().decode("utf-8-sig"), known.year, "CP" if known.kind == "exec_cp" else "AE")
            )

    for path in sorted(folder.iterdir() if folder.is_dir() else []):
        if path.suffix.lower() == ".zip":
            with zipfile.ZipFile(path) as archive:
                for member in sorted(archive.namelist()):
                    if not member.endswith("/") and recognise(member.rsplit("/", 1)[-1]):
                        take(member, lambda archive=archive, member=member: archive.read(member))
        elif path.is_file():
            take(path.name, path.read_bytes)
    return BudgetSources(exec_rows, plf_rows, sorted(recognised), sorted(set(ignored)))


def general_budget_labels(plf_rows: Iterable[dict]) -> dict[str, str]:
    """Accounts code and label (accented) of each general-budget mission of the latest finance bill."""
    rows = [row for row in plf_rows if row.get("Code Mission")]
    latest = max((row["year"] for row in rows), default=0)
    return {
        mission_code(str(row["Code Mission"])): " ".join(str(row.get("Mission") or "").split())
        for row in rows
        if row["year"] == latest
    }


def _programme_number(label: str) -> str:
    match = PROGRAMME_NUMBER_RE.search(label or "")
    return match.group(1) if match else ""


def _programme_codes(plf_rows: Iterable[dict]) -> dict[str, str]:
    """Programme number to mission code. The latest finance bill wins when a programme moved."""
    codes: dict[str, str] = {}
    for row in sorted(plf_rows, key=lambda r: r["year"]):
        if row.get("Programme") in (None, "") or not row.get("Code Mission"):
            continue
        codes[str(int(float(row["Programme"])))] = mission_code(str(row["Code Mission"]))
    return codes


def _whole(total: Decimal) -> int:
    return int(total.to_integral_value(rounding=ROUND_HALF_UP))


def credits(
    exec_rows: Iterable[dict], plf_rows: Iterable[dict], aliases: dict[str, str] | None = None
) -> list[MissionCredit]:
    """Credits per mission code, year and stage (`plf`, `lfi`, `executed`), sorted by code, year, stage."""
    aliases = aliases or {}
    plf_rows = list(plf_rows)
    by_programme = _programme_codes(plf_rows)
    sums: dict[tuple[str, int, str], dict[str, Decimal]] = defaultdict(lambda: {"ae": Decimal(0), "cp": Decimal(0)})
    for row in plf_rows:
        code = aliases.get(mission_code(str(row["Code Mission"])), mission_code(str(row["Code Mission"])))
        stage = row.get("stage", "plf")
        ae_column, cp_column = _amount_columns(stage, row["year"])
        key = (code, row["year"], stage)
        sums[key]["ae"] += to_decimal(row.get(ae_column))
        sums[key]["cp"] += to_decimal(row.get(cp_column))
    for row in exec_rows:
        code = by_programme.get(_programme_number(row.get("Programme", "")), "")
        if not code:
            continue
        code = aliases.get(code, code)
        side = "ae" if row["kind"] == "AE" else "cp"
        for stage, column in (("lfi", "LFI"), ("executed", EXECUTED_COLUMN[row["kind"]])):
            sums[(code, row["year"], stage)][side] += to_decimal(row.get(column))
    return [
        MissionCredit(code, year, stage, _whole(total["ae"]), _whole(total["cp"]))
        for (code, year, stage), total in sorted(sums.items())
    ]


def unmapped_programmes(exec_rows: Iterable[dict], plf_rows: Iterable[dict]) -> list[tuple[str, str, str]]:
    """(programme number, programme label, mission label) of the executed rows no PLF programme explains."""
    by_programme = _programme_codes(plf_rows)
    gone: set[tuple[str, str, str]] = set()
    for row in exec_rows:
        label = row.get("Programme", "")
        number = _programme_number(label)
        if number not in by_programme:
            gone.add((number, PROGRAMME_NUMBER_RE.sub("", label).strip(), row.get("Mission", "")))
    return sorted(gone)
