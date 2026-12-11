"""Reading Insee's tables of public money (public_finance.py) from small hand-made .xlsx files."""

from __future__ import annotations

import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

from public_finance import PUBLIC_FILES, Revenue, download, Spending, Tax, load_public_finance, read_xlsx, revenue, spending, taxes


def xlsx(rows: list[dict[str, object]]) -> bytes:
    """An .xlsx whose first sheet holds the rows (column letter -> text or number); texts are shared strings."""
    strings: list[str] = []
    lines = []
    for number, row in enumerate(rows, start=1):
        cells = []
        for column, value in row.items():
            ref = f"{column}{number}"
            if isinstance(value, str):
                strings.append(value)
                cells.append(f'<c r="{ref}" t="s"><v>{len(strings) - 1}</v></c>')
            else:
                cells.append(f'<c r="{ref}"><v>{value}</v></c>')
        lines.append(f'<row r="{number}">{"".join(cells)}</row>')
    main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    sheet = f'<worksheet xmlns="{main}"><sheetData>{"".join(lines)}</sheetData></worksheet>'
    shared = f'<sst xmlns="{main}">{"".join(f"<si><t>{escape(text)}</t></si>" for text in strings)}</sst>'
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr("xl/sharedStrings.xml", shared)
        archive.writestr("xl/worksheets/sheet1.xml", sheet)
    return out.getvalue()


# 3.307: sector in A, code in C, label in D, years from E.
T3307 = [
    {"A": "3.307 Répartition par sous-secteur des dépenses consolidées"},
    {"D": "Annuel", "E": 2024, "F": 2025, "G": 2023},
    {"A": "REF_SECTOR", "B": "Secteur", "C": "EXPENDITURE", "D": "Fonction"},
    {"A": "S13", "B": "Administrations publiques", "C": "_Z", "D": "Total", "E": 1670.5, "F": 1714.112, "G": 1600},
    {"A": "S13", "B": "Administrations publiques", "C": "GF10", "D": "10 - Protection sociale", "E": 690.0, "F": 714.999},
    {"A": "S13", "B": "Administrations publiques", "C": "GF1002", "D": "      10.2 - Vieillesse", "E": 390.0, "F": 405.893},
    {"A": "S13", "B": "Administrations publiques", "C": "GF1008", "D": "      10.8 - Protection sociale n.c.a."},
    {"A": "S1311", "B": "Administration centrale", "C": "GF10", "D": "10 - Protection sociale", "F": 50.25},
    {"A": "S1312", "B": "Administrations d'États fédérés", "C": "GF10", "D": "10 - Protection sociale", "F": 1},
    {"A": "Source : Insee, comptes nationaux base 2020"},
]

# 3.201: label in B, years from C. Spending first, repeating revenue labels; then the sub-sectors' tables.
T3201 = [
    {"A": "3.201 Dépenses et recettes des administrations publiques"},
    {"C": 2024, "D": 2025, "E": 2023},
    {"B": "DEPENSES "},
    {"B": "Revenus de la propriété autres que les intérêts (D4 hors D41)", "C": 0.1, "D": 0.089},
    {"B": "Impôts courants sur le revenu et le patrimoine (D5)", "C": 0.2, "D": 0.159},
    {"B": "Autres transferts courants (D7 hors D73)", "C": 90, "D": 93.9642},
    {"B": "Total des dépenses", "C": 1670.5, "D": 1714.1},
    {"B": "RECETTES"},
    {"B": "Recettes de production", "C": 128.0, "D": 130.9},
    {"B": "Revenus de la propriété", "C": 22.0, "D": 23.0},
    {"B": "Impôts et cotisations sociales", "C": 1340.0, "D": 1374.1},
    {"B": "Impôts sur la production et les importations (D2)", "C": 460.0, "D": 470.4},
    {"B": "Impôts courants sur le revenu et le patrimoine (D5)", "C": 380.0, "D": 389.9},
    {"B": "Impôts en capital à recevoir (D91r)", "C": 20.0, "D": 21.7},
    {"B": "Transferts de recettes fiscales  (D733)", "D": 0.0},
    {"B": "Cotisations sociales nettes (D61)", "C": 490.0, "D": 498.7},
    {"B": "Impôts et cotisations dus non recouvrables nets (D995)", "C": -6.0, "D": -6.7},
    {"B": "Autres transferts", "C": 33.0, "D": 34.5},
    {"B": "Total des recettes", "C": 1527.0, "D": 1562.5},
    {"B": "SOLDES"},
    {"B": "Capacité (+) ou besoin (-) de financement (B9NF)", "C": -143.5, "D": -151.6},
    {"B": "Administration centrale"},
    {"B": "Total des dépenses", "D": 700.0},
    {"B": "Recettes de production", "D": 1.0},
]

T3217 = [
    {"A": "3.217 Principaux impôts par catégorie"},
    {"C": 2024.0, "D": 2025.0, "E": 2023.0},
    {"B": "Taxe sur la valeur ajoutée (TVA) (D211)", "C": 205.0, "D": 208.8},
    {"B": "  Accises sur les produits énergétiques (TICPE)", "D": 30.5},
    {"B": "  Contribution sociale généralisée (CSG) (**)", "D": 156.6},
    {"B": "  Impôt sur le revenu des personnes physiques (IRPP), avant crédits d'impôt", "D": 103.6},
    {"B": "  Impôt sur les sociétés (IS), avant crédits d'impôt", "D": 69.5},
    {"B": "  Taxe d'habitation", "D": 2.9},
]

BILLION = 1_000_000_000


class ReadXlsxTests(unittest.TestCase):
    def test_shared_strings_numbers_and_empty_cells(self) -> None:
        rows = read_xlsx(xlsx([{"A": "Total", "C": 12.5}, {}, {"B": " "}]))
        self.assertEqual(rows, [{"A": "Total", "C": "12.5"}, {}, {}])


class SpendingTests(unittest.TestCase):
    def test_functions_by_sector_in_euros(self) -> None:
        found = spending(read_xlsx(xlsx(T3307)))
        self.assertIn(Spending(2025, "all", "total", "Total", 1_714_112_000_000), found)
        self.assertIn(Spending(2025, "all", "10", "Protection sociale", 714_999_000_000), found)
        self.assertIn(Spending(2025, "all", "10.2", "Vieillesse", 405_893_000_000), found)
        self.assertIn(Spending(2025, "central", "10", "Protection sociale", 50_250_000_000), found)
        self.assertIn(Spending(2023, "all", "total", "Total", 1600 * BILLION), found)

    def test_empty_cells_and_unknown_sectors_are_left_out(self) -> None:
        found = spending(read_xlsx(xlsx(T3307)))
        self.assertFalse([row for row in found if row.code == "10.8"])
        self.assertFalse([row for row in found if row.year == 2023 and row.code != "total"])
        self.assertEqual({row.sector for row in found}, {"all", "central"})


class RevenueTests(unittest.TestCase):
    def test_kinds_and_borrowing_add_up_to_spending(self) -> None:
        found = {row.kind: row.amount for row in revenue(read_xlsx(xlsx(T3201))) if row.year == 2025}
        self.assertEqual(found["taxes"], 875_300_000_000)  # 470.4 + 389.9 + 21.7 + 0 - 6.7
        self.assertEqual(found["contributions"], 498_700_000_000)
        self.assertEqual(found["sales"], 130_900_000_000)
        self.assertEqual(found["property"], 23 * BILLION)
        self.assertEqual(found["transfers"], 34_500_000_000)
        self.assertEqual(found["borrowing"], 151_600_000_000)
        self.assertEqual(found["spending"], 1_714_100_000_000)
        self.assertEqual(found["revenue"], 1_562_500_000_000)
        parts = sum(found[kind] for kind in ("taxes", "contributions", "sales", "property", "transfers", "borrowing"))
        # The file rounds each figure: the parts add up to the spending within a few rounding steps.
        self.assertLessEqual(abs(parts - found["spending"]), BILLION // 5)

    def test_a_missing_small_item_counts_as_zero(self) -> None:
        found = {row.kind: row.amount for row in revenue(read_xlsx(xlsx(T3201))) if row.year == 2024}
        self.assertEqual(found["taxes"], 854 * BILLION)  # D733 empty in 2024

    def test_a_year_missing_a_main_item_is_left_out(self) -> None:
        self.assertNotIn(2023, {row.year for row in revenue(read_xlsx(xlsx(T3201)))})

    def test_no_spending_total_gives_nothing(self) -> None:
        rows = [row for row in T3201 if row.get("B") != "Total des dépenses"]
        self.assertEqual(revenue(read_xlsx(xlsx(rows))), [])


class TaxTests(unittest.TestCase):
    def test_main_taxes_with_clean_labels(self) -> None:
        found = [row for row in taxes(read_xlsx(xlsx(T3217))) if row.year == 2025]
        self.assertIn(Tax(2025, "Taxe sur la valeur ajoutée (TVA)", 208_800_000_000), found)
        self.assertIn(Tax(2025, "Contribution sociale généralisée (CSG)", 156_600_000_000), found)
        self.assertIn(Tax(2025, "Impôt sur le revenu des personnes physiques (IRPP)", 103_600_000_000), found)
        self.assertIn(Tax(2025, "Impôt sur les sociétés (IS)", 69_500_000_000), found)
        self.assertIn(Tax(2025, "Accises sur les produits énergétiques (TICPE)", 30_500_000_000), found)
        self.assertNotIn("Taxe d'habitation", {row.label for row in found})


class LoadTests(unittest.TestCase):
    def test_reads_the_files_present_and_skips_broken_ones(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            (folder / "T_3307_fr.xlsx").write_bytes(xlsx(T3307))
            (folder / "t_3201_fr.xlsx").write_bytes(b"<html>Erreur</html>")
            finance = load_public_finance(folder)
        self.assertEqual(finance.read, ["T_3307_fr.xlsx"])
        self.assertTrue(finance.spending)
        self.assertEqual((finance.revenue, finance.taxes), ([], []))


class DownloadTests(unittest.TestCase):
    def test_saves_xlsx_and_skips_errors_and_pages(self) -> None:
        answers = {PUBLIC_FILES[0].url: xlsx(T3307), PUBLIC_FILES[1].url: b"<html>maintenance</html>"}

        def opener(url: str) -> bytes:
            if url not in answers:
                raise OSError("timeout")
            return answers[url]

        with tempfile.TemporaryDirectory() as tmp:
            saved = download(Path(tmp) / "insee", opener)
            self.assertEqual(saved, [PUBLIC_FILES[0].name])
            self.assertEqual(sorted(path.name for path in (Path(tmp) / "insee").iterdir()), [PUBLIC_FILES[0].name])


if __name__ == "__main__":
    unittest.main()
