from __future__ import annotations

import tempfile
import unittest
import zipfile
from pathlib import Path

from state_credits import (
    CREDIT_FILES, MissionCredit, credits, load_budget_sources, read_exec_csv, read_lfi, read_plf, source_url,
    to_decimal, unmapped_programmes,
)


COURT = Path(__file__).resolve().parent / "fixtures" / "court"
EXEC_CP = read_exec_csv(COURT / "credits_exec_sample.csv", year=2025, kind="CP")
EXEC_AE = read_exec_csv(COURT / "credits_exec_ae_sample.csv", year=2025, kind="AE")
PLF = read_plf(COURT / "credits_plf_sample.csv", year=2026)
LFI = read_lfi(COURT / "credits_lfi_sample.csv", year=2026)


def column(path: str, programme: str, name: str, titles: str | None = None) -> list[str]:
    import csv

    with open(COURT / path, encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle, delimiter=";"))
    return [r[name] for r in rows if r["Programme"].endswith(f" - {programme}")]


def total(path: str, programmes: list[str], name: str) -> int:
    from decimal import Decimal

    values = [Decimal(v.replace(",", ".")) for p in programmes for v in column(path, p, name)]
    return int(sum(values).to_integral_value(rounding="ROUND_HALF_UP"))


class ReadingTests(unittest.TestCase):
    def test_decimal_comma_is_read_as_a_decimal(self) -> None:
        self.assertEqual(str(to_decimal("2490055,52")), "2490055.52")
        self.assertEqual(str(to_decimal("1339439190")), "1339439190")
        self.assertEqual(str(to_decimal("1 234,5")), "1234.5")
        self.assertEqual(str(to_decimal(12.5)), "12.5")
        self.assertEqual(to_decimal(""), 0)
        self.assertEqual(to_decimal(None), 0)

    def test_plf_keeps_the_general_budget_only(self) -> None:
        self.assertTrue(any(raw["Type Mission"] == "BA" for raw in read_plf_all()))
        self.assertEqual({raw["Type Mission"] for raw in PLF}, {"BG"})

    def test_programme_numbers_read_as_floats_or_text(self) -> None:
        self.assertEqual({int(float(raw["Programme"])) for raw in PLF}, {113, 144, 146, 139, 140, 159})


def read_plf_all():
    import csv

    with open(COURT / "credits_plf_sample.csv", encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle, delimiter=";"))


class CreditsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.found = credits(EXEC_CP + EXEC_AE, PLF)
        self.by_key = {(c.code, c.year, c.stage): c for c in self.found}

    def test_executed_credits_attach_to_the_mission_code_through_the_programme_number(self) -> None:
        self.assertEqual(
            {(c.code, c.year, c.stage) for c in self.found},
            {(code, 2025, stage) for code in ("MDA", "MEC", "MTA") for stage in ("lfi", "executed")}
            | {(code, 2026, "plf") for code in ("MDA", "MEC", "MTA")},
        )
        # Programme 139 and 140 belong to EC in the PLF: "Enseignement scolaire".
        executed = self.by_key[("MEC", 2025, "executed")]
        self.assertEqual(executed.cp, total("credits_exec_sample.csv", ["139", "140"], "Depenses_constatees"))
        self.assertEqual(executed.ae, total("credits_exec_ae_sample.csv", ["139", "140"], "AE_Consommees"))

    def test_credits_sum_every_title_of_a_programme(self) -> None:
        voted = self.by_key[("MEC", 2025, "lfi")]
        self.assertEqual(voted.cp, total("credits_exec_sample.csv", ["139", "140"], "LFI"))
        # Both titles of programme 139 are in the fixture: the total is above one title alone.
        self.assertGreater(voted.cp, 8010855803 + 27409147658)

    def test_plf_credits_sum_actions_and_titles_of_the_general_budget(self) -> None:
        proposed = self.by_key[("MDA", 2026, "plf")]
        rows = [r for r in PLF if r["Code Mission"] == "DA"]
        self.assertEqual(proposed.cp, sum(round(float(str(r["CP PLF"]).replace(",", "."))) for r in rows))
        self.assertEqual(proposed.ae, sum(round(float(str(r["AE PLF"]).replace(",", "."))) for r in rows))
        # The fixture also holds a "BA" row: no mission code of the general budget gets its euros.
        self.assertNotIn(("XC", 2026, "plf"), {(c.code, c.year, c.stage) for c in self.found})
        self.assertNotIn(("MXC", 2026, "plf"), {(c.code, c.year, c.stage) for c in self.found})

    def test_amounts_are_whole_euros(self) -> None:
        for item in self.found:
            self.assertIsInstance(item, MissionCredit)
            self.assertIsInstance(item.ae, int)
            self.assertIsInstance(item.cp, int)

    def test_closed_programme_keeps_its_label_and_is_reported(self) -> None:
        gone = unmapped_programmes(EXEC_CP + EXEC_AE, PLF)
        self.assertEqual(gone, [("363", "Compétitivité", "Plan de relance")])
        self.assertNotIn("Plan de relance", {c.code for c in self.found})
        self.assertEqual(len(self.found), 9)

    def test_old_code_follows_the_alias(self) -> None:
        aliased = credits(EXEC_CP + EXEC_AE, PLF, aliases={"MEC": "MEZ"})
        self.assertIn(("MEZ", 2025, "executed"), {(c.code, c.year, c.stage) for c in aliased})
        self.assertNotIn("MEC", {c.code for c in aliased})


class VotedTests(unittest.TestCase):
    """The LFI file: what Parliament voted for the coming year, per action and title, T2 and other titles together."""

    def test_lfi_keeps_the_general_budget_only(self) -> None:
        self.assertTrue(LFI)
        self.assertEqual({row["Type Mission"] for row in LFI}, {"BG"})

    def test_voted_credits_sum_the_total_columns(self) -> None:
        import csv
        from decimal import Decimal

        with open(COURT / "credits_lfi_sample.csv", encoding="utf-8", newline="") as handle:
            rows = [r for r in csv.DictReader(handle, delimiter=";") if r["Code Mission"] == "DA" and r["Type Mission"] == "BG"]
        found = {(c.code, c.year, c.stage): c for c in credits([], PLF + LFI)}
        voted = found[("MDA", 2026, "lfi")]
        self.assertEqual(voted.ae, int(sum(Decimal(r["AE (T2 + Hors T2) LFI  2026"]) for r in rows)))
        self.assertEqual(voted.cp, int(sum(Decimal(r["CP (T2 + Hors T2) LFI  2026"]) for r in rows)))
        self.assertIn(("MDA", 2026, "plf"), found)
        self.assertNotEqual(voted.cp, found[("MDA", 2026, "plf")].cp)

    def test_lfi_without_plf_still_gives_voted_credits_and_labels(self) -> None:
        from state_credits import general_budget_labels

        found = {(c.code, c.year, c.stage) for c in credits([], LFI)}
        self.assertEqual(found, {(code, 2026, "lfi") for code in ("MDA", "MEC", "MTA")})
        self.assertEqual(general_budget_labels(LFI)["MDA"], "Défense")


class SourcesTests(unittest.TestCase):
    def test_every_known_file_has_a_year_a_kind_and_an_https_url(self) -> None:
        self.assertGreaterEqual(len(CREDIT_FILES), 2)
        for known in CREDIT_FILES:
            self.assertTrue(known.url.startswith("https://www.budget.gouv.fr/"))
            self.assertIn(known.kind, {"exec_cp", "exec_ae", "plf", "lfi"})

    def test_source_url_by_year_and_stage(self) -> None:
        plrg = "https://www.budget.gouv.fr/documentation/documents-budgetaires/exercice-2025/projet-loi-relatif-aux-resultats"
        plf = "https://www.budget.gouv.fr/documentation/documents-budgetaires-lois/exercice-2026/projet-loi-finances-les/plf-2026-donnees-chiffrees"
        self.assertEqual(source_url(2025, "lfi"), plrg)
        self.assertEqual(source_url(2025, "executed"), plrg)
        self.assertEqual(source_url(2026, "plf"), plf)
        self.assertEqual(
            source_url(2026, "lfi"),
            "https://www.budget.gouv.fr/documentation/documents-budgetaires-lois/exercice-2026/loi-finances-initiale-2026-lfi",
        )
        self.assertEqual(source_url(2031, "plf"), "")

    def test_a_folder_of_files_is_read_by_name_inside_a_zip_and_loose(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            with zipfile.ZipFile(folder / "plrg-2025-donnees-ouvertes-v2.zip", "w") as archive:
                archive.write(COURT / "credits_exec_sample.csv", "fichiers comptables/Annexe1-Etat_CP-2025.csv")
                archive.write(COURT / "credits_exec_ae_sample.csv", "fichiers comptables/Annexe1-Etat_AE-2025.csv")
                archive.writestr("fichiers comptables/Annexe1-Etat_AE_CP-2025.csv", "Mission;Programme\n")
            (folder / "budget-plf-2026-depenses-destination-nature.csv").write_bytes(
                (COURT / "credits_plf_sample.csv").read_bytes()
            )
            (folder / "budget-lfi-2026-credits-votes.csv").write_bytes((COURT / "credits_lfi_sample.csv").read_bytes())
            (folder / "notes.txt").write_text("not a budget file", encoding="utf-8")
            sources = load_budget_sources(folder)
        self.assertEqual(len(sources.exec_rows), len(EXEC_CP) + len(EXEC_AE))
        self.assertEqual(len(sources.plf_rows), len(PLF) + len(LFI))
        self.assertEqual(sorted(sources.recognised), [
            "Annexe1-Etat_AE-2025.csv", "Annexe1-Etat_CP-2025.csv", "budget-lfi-2026-credits-votes.csv",
            "budget-plf-2026-depenses-destination-nature.csv",
        ])
        found = credits(sources.exec_rows, sources.plf_rows)
        self.assertEqual({(c.code, c.year, c.stage) for c in found}, {
            (code, year, stage) for code in ("MDA", "MEC", "MTA")
            for year, stage in ((2025, "lfi"), (2025, "executed"), (2026, "plf"), (2026, "lfi"))
        })

    def test_an_empty_folder_gives_nothing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            sources = load_budget_sources(Path(tmp))
        self.assertEqual((sources.exec_rows, sources.plf_rows, sources.recognised), ([], [], []))


if __name__ == "__main__":
    unittest.main()
