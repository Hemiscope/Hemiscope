"""Public money as a whole: where it comes from and where it goes, for every public body together.

Source: Insee, annual national accounts (base 2020), published each year at the start of December. Three
tables, downloaded as `.xlsx` by refresh-data (insee.fr serves them to robots; `PUBLIC_FILES` says which):

- 3.307, "Répartition par sous-secteur des dépenses consolidées des administrations publiques ventilées par
  fonction": spending by function of the COFOG classification, for all public bodies consolidated (S13: a
  euro the State gives a town is counted once) and for each sub-sector (S1311 central: the State and its
  agencies, S1313 local, S1314 social security). One row per sub-sector and function, years in columns.
- 3.201, "Dépenses et recettes des administrations publiques": total spending, revenue by kind (taxes,
  social contributions, sales, property income, other transfers) and the borrowing need of the year. One row
  per item (label in column B), years in columns.
- 3.217, "Principaux impôts par catégorie": the main taxes, one row per tax.

Amounts are in billions of euros in the files and stored in whole euros. An `.xlsx` is a ZIP of XML files: it is
read here with the standard library only.

Revenue kinds, as shown to a reader (`REVENUE_KINDS`): the Insee items are summed into six lines that add up,
with the borrowing, to the year's spending. Taxes are net of what was due and will never be collected (the
Insee item D995, about 7 billion euros a year), so the six lines add up exactly.
"""

from __future__ import annotations

import io
import re
import zipfile
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import NamedTuple
from xml.etree import ElementTree

SPENDING_PAGE = "https://www.insee.fr/fr/statistiques/8988847"
REVENUE_PAGE = "https://www.insee.fr/fr/statistiques/8988845"


class PublicFile(NamedTuple):
    name: str  # the file name refresh-data saves it under
    url: str  # where insee.fr serves it
    page: str  # the page that lists it, linked from Hemiscope


# Updated once a year, when Insee publishes the accounts of the previous year (early December).
PUBLIC_FILES = (
    PublicFile("T_3307_fr.xlsx", "https://www.insee.fr/fr/statistiques/fichier/8988847/T_3307_fr.xlsx", SPENDING_PAGE),
    PublicFile("t_3201_fr.xlsx", "https://www.insee.fr/fr/statistiques/fichier/8988845/t_3201_fr.xlsx", REVENUE_PAGE),
    PublicFile("t_3217_fr.xlsx", "https://www.insee.fr/fr/statistiques/fichier/8988845/t_3217_fr.xlsx", REVENUE_PAGE),
)

SECTORS = {"S13": "all", "S1311": "central", "S1313": "local", "S1314": "social_security"}

# Kind shown to a reader -> label prefixes of the 3.201 rows summed into it (the label, not the code, is
# what the file gives in column B; codes in parentheses vary in spacing).
REVENUE_KINDS: dict[str, tuple[str, ...]] = {
    "taxes": (
        "Impôts sur la production et les importations",
        "Impôts courants sur le revenu et le patrimoine",
        "Impôts en capital",
        "Transferts de recettes fiscales",
        "Impôts et cotisations dus non recouvrables",
    ),
    "contributions": ("Cotisations sociales nettes",),
    "sales": ("Recettes de production",),
    "property": ("Revenus de la propriété",),
    "transfers": ("Autres transferts",),
}
TOTAL_SPENDING = "Total des dépenses"
TOTAL_REVENUE = "Total des recettes"
BALANCE = "Capacité (+) ou besoin (-) de financement"

# The main taxes, by label prefix in 3.217, in the order of the file.
MAIN_TAXES = (
    "Taxe sur la valeur ajoutée",
    "Contribution sociale généralisée",
    "Impôt sur le revenu des personnes physiques",
    "Impôt sur les sociétés",
    "Taxe foncière",
    "Accises sur les produits énergétiques",
    "Droits de mutation à titre gratuit",
)

YEAR_RE = re.compile(r"^(19|20)\d\d(\.0)?$")


class Spending(NamedTuple):
    year: int
    sector: str  # all | central | local | social_security
    code: str  # COFOG code: "01" to "10", then "10.2" for a group
    label: str
    amount: int  # euros


class Revenue(NamedTuple):
    year: int
    kind: str  # taxes | contributions | sales | property | transfers | borrowing | spending | revenue
    amount: int


class Tax(NamedTuple):
    year: int
    label: str
    amount: int


# ---------- Reading an .xlsx with the standard library ----------

_NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
_CELL_RE = re.compile(r"^([A-Z]+)(\d+)$")


def read_xlsx(content: bytes) -> list[dict[str, str]]:
    """Rows of the first sheet, each a mapping of column letter to cell text ("" cells left out)."""
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        names = set(archive.namelist())
        strings: list[str] = []
        if "xl/sharedStrings.xml" in names:
            root = ElementTree.fromstring(archive.read("xl/sharedStrings.xml"))
            strings = ["".join(t.text or "" for t in si.iter(f"{{{_NS['m']}}}t")) for si in root.findall("m:si", _NS)]
        sheet = "xl/worksheets/sheet1.xml"
        if sheet not in names:
            sheet = sorted(name for name in names if name.startswith("xl/worksheets/sheet"))[0]
        root = ElementTree.fromstring(archive.read(sheet))
    rows: list[dict[str, str]] = []
    for row in root.iter(f"{{{_NS['m']}}}row"):
        cells: dict[str, str] = {}
        for cell in row.findall("m:c", _NS):
            match = _CELL_RE.match(cell.get("r", ""))
            if not match:
                continue
            kind = cell.get("t")
            value = cell.find("m:v", _NS)
            if kind == "s" and value is not None and value.text is not None:
                text = strings[int(value.text)]
            elif kind == "inlineStr":
                text = "".join(t.text or "" for t in cell.iter(f"{{{_NS['m']}}}t"))
            else:
                text = value.text if value is not None and value.text is not None else ""
            if text.strip():
                cells[match.group(1)] = text
        rows.append(cells)
    return rows


def _years(rows: list[dict[str, str]]) -> dict[str, int]:
    """Column letter -> year, from the first row that holds at least three years."""
    for row in rows:
        years = {column: int(float(text)) for column, text in row.items() if YEAR_RE.match(text.strip())}
        if len(years) >= 3:
            return years
    return {}


def _euros(billions: str) -> int | None:
    try:
        value = Decimal(billions.strip()) * Decimal(1_000_000_000)
    except Exception:  # noqa: BLE001 - a note or an empty cell is not an amount
        return None
    return int(value.to_integral_value(rounding=ROUND_HALF_UP))


def _clean(label: str) -> str:
    return " ".join(label.split())


# ---------- 3.307: spending by function ----------

def spending(rows: list[dict[str, str]]) -> list[Spending]:
    """Spending by sub-sector and COFOG function (top level and groups), every year of the file."""
    years = _years(rows)
    found: list[Spending] = []
    for row in rows:
        sector = SECTORS.get(row.get("A", "").strip())
        code = row.get("C", "").strip()
        if sector is None or not code:
            continue
        if code == "_Z":
            cofog = "total"
        elif re.fullmatch(r"GF\d{2}", code):
            cofog = code[2:]
        elif re.fullmatch(r"GF\d{4}", code):
            cofog = f"{code[2:4]}.{int(code[4:])}"
        else:
            continue
        label = re.sub(r"^\d{2}(\.\d+)?\s*-\s*", "", _clean(row.get("D", "")))
        for column, year in years.items():
            amount = _euros(row.get(column, ""))
            if amount is not None:
                found.append(Spending(year, sector, cofog, label, amount))
    return sorted(found)


# ---------- 3.201: revenue and borrowing ----------

def _row_by_prefix(rows: list[dict[str, str]], prefix: str) -> dict[str, str] | None:
    return next((row for row in rows if _clean(row.get("B", "")).startswith(prefix)), None)


def revenue(rows: list[dict[str, str]]) -> list[Revenue]:
    """Revenue by kind, the borrowing need and both totals, for every year whose figures are all there.

    Spending comes first in the file and repeats some revenue labels ("Impôts courants sur le revenu et le
    patrimoine" paid by public bodies): revenue rows are looked for after the spending total only. The file
    then repeats the table for each sub-sector: the first one is all public bodies.
    """
    years = _years(rows)
    found: list[Revenue] = []
    spent_row = _row_by_prefix(rows, TOTAL_SPENDING)
    if spent_row is None:
        return []
    rows = rows[rows.index(spent_row):]
    revenue_row = _row_by_prefix(rows, TOTAL_REVENUE)
    balance_row = _row_by_prefix(rows, BALANCE)
    if not (spent_row and revenue_row and balance_row):
        return []
    for column, year in years.items():
        amounts: dict[str, int] = {}
        complete = True
        for kind, prefixes in REVENUE_KINDS.items():
            total = 0
            for prefix in prefixes:
                row = _row_by_prefix(rows, prefix)
                value = _euros(row.get(column, "")) if row else None
                if value is None:
                    # D733 and D995 are empty in early years: a missing small item is zero.
                    if prefix.startswith(("Transferts de recettes", "Impôts et cotisations dus")):
                        continue
                    complete = False
                    break
                total += value
            if not complete:
                break
            amounts[kind] = total
        spent, received, balance = (_euros(r.get(column, "")) for r in (spent_row, revenue_row, balance_row))
        if not complete or None in (spent, received, balance):
            continue
        amounts["borrowing"] = -balance  # type: ignore[operator]
        amounts["spending"] = spent  # type: ignore[assignment]
        amounts["revenue"] = received  # type: ignore[assignment]
        found.extend(Revenue(year, kind, amount) for kind, amount in amounts.items())
    return sorted(found)


# ---------- 3.217: main taxes ----------

def taxes(rows: list[dict[str, str]]) -> list[Tax]:
    """The main taxes (`MAIN_TAXES`), every year of the file; the label is the official one, codes removed."""
    years = _years(rows)
    found: list[Tax] = []
    for prefix in MAIN_TAXES:
        row = _row_by_prefix(rows, prefix)
        if row is None:
            continue
        label = re.sub(r"\s*\((?:[A-Z]\d+[^)]*|\*+)\)", "", _clean(row["B"]))
        label = re.sub(r",? avant crédits? d'impôts?", "", label).strip()
        for column, year in years.items():
            amount = _euros(row.get(column, ""))
            if amount is not None:
                found.append(Tax(year, label, amount))
    return sorted(found)


class PublicFinance(NamedTuple):
    spending: list[Spending]
    revenue: list[Revenue]
    taxes: list[Tax]
    read: list[str]


def load_public_finance(folder: Path) -> PublicFinance:
    """Read the files of `PUBLIC_FILES` found in the folder; a missing or unreadable file leaves its part empty."""
    parts: dict[str, list] = {"spending": [], "revenue": [], "taxes": []}
    read: list[str] = []
    readers = {"T_3307_fr.xlsx": ("spending", spending), "t_3201_fr.xlsx": ("revenue", revenue), "t_3217_fr.xlsx": ("taxes", taxes)}
    for known in PUBLIC_FILES:
        path = folder / known.name
        if not path.is_file():
            continue
        try:
            rows = read_xlsx(path.read_bytes())
        except (zipfile.BadZipFile, ElementTree.ParseError, KeyError, IndexError):
            continue
        part, reader = readers[known.name]
        parts[part] = reader(rows)
        read.append(known.name)
    return PublicFinance(parts["spending"], parts["revenue"], parts["taxes"], read)


def page_of(kind: str) -> str:
    """The Insee page a part comes from: `spending`, `revenue` or `taxes`."""
    return SPENDING_PAGE if kind == "spending" else REVENUE_PAGE


def download(folder: Path, opener=None) -> list[str]:
    """Save each file of `PUBLIC_FILES` in the folder; one that fails or is not an .xlsx is skipped and named.

    Returns the names saved. refresh-data runs this; the build reads whatever is there.
    """
    import urllib.request

    folder.mkdir(parents=True, exist_ok=True)
    open_url = opener or (lambda url: urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Hemiscope"}), timeout=60).read())
    saved: list[str] = []
    for known in PUBLIC_FILES:
        try:
            content = open_url(known.url)
        except OSError as error:
            print(f"Insee: {known.name} not downloaded ({error})")
            continue
        if not content.startswith(b"PK"):
            print(f"Insee: {known.name} is not an .xlsx, skipped")
            continue
        (folder / known.name).write_bytes(content)
        saved.append(known.name)
    return saved


if __name__ == "__main__":
    import sys

    saved = download(Path(sys.argv[1] if len(sys.argv) > 1 else "data/raw/insee"))
    print(f"Insee: {len(saved)} of {len(PUBLIC_FILES)} files saved")
