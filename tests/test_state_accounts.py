from __future__ import annotations

import csv
import gzip
import json
import tempfile
import unittest
from pathlib import Path

import state_accounts
from state_accounts import (
    aggregate, amendment_slugs, is_outside_general_budget, load_aliases, mission_code, mission_slug, read_dump,
)


COURT = Path(__file__).resolve().parent / "fixtures" / "court"
ROWS = json.loads((COURT / "balances_sample.json").read_text(encoding="utf-8"))
MISSIONS_DIR = Path(__file__).resolve().parents[1] / "court"


def row(year, code, label, category="Charges", amount=0.0, purpose=None):
    out = {"annee": f"{year}-01-01T00:00:00+00:00", "mission": code, "libellemission": label, "categorie": category}
    if purpose is None:
        out["sum(balance_sortie)"] = amount
    else:
        out["texte_1"] = purpose
    return out


class MissionCodeTests(unittest.TestCase):
    def test_amendment_code_maps_to_accounts_code(self) -> None:
        self.assertEqual(mission_code("TA"), "MTA")
        self.assertEqual(mission_code("OA"), "MOA")
        self.assertEqual(mission_code(""), "")

    def test_slug_is_ascii_lowercase_hyphenated(self) -> None:
        self.assertEqual(
            mission_slug("Écologie, développement et mobilité durables"), "ecologie-developpement-et-mobilite-durables"
        )
        self.assertEqual(mission_slug("Action extérieure de l’État"), "action-exterieure-de-l-etat")
        self.assertEqual(mission_slug("  Cœur  d'Œuvre -- X "), "coeur-d-oeuvre-x")

    def test_three_digit_codes_are_kept_but_flagged_outside_the_general_budget(self) -> None:
        missions, charges = aggregate(ROWS)
        by_code = {mission.code: mission for mission in missions}
        self.assertIn("903", by_code)
        self.assertTrue(is_outside_general_budget("903"))
        self.assertFalse(is_outside_general_budget("MTA"))
        self.assertIn(("903", 2025, 57933332515), charges)


class AggregateTests(unittest.TestCase):
    def test_charges_sum_only_the_charges_category(self) -> None:
        # The fixture holds a "Produits" row next to the "Charges" row of MEC in 2024.
        _, charges = aggregate(ROWS)
        by_key = {(code, year): value for code, year, value in charges}
        mec = [r for r in ROWS if r.get("mission") == "MEC" and r["annee"][:4] == "2024" and "categorie" in r]
        self.assertEqual({r["categorie"] for r in mec}, {"Charges", "Produits"})
        charge = next(r["sum(balance_sortie)"] for r in mec if r["categorie"] == "Charges")
        self.assertEqual(by_key[("MEC", 2024)], round(charge))
        self.assertEqual(by_key[("MEC", 2024)], 87501557942)

    def test_charges_add_several_rows_of_one_mission_and_year(self) -> None:
        rows = [row(2024, "MAA", "Action", amount=10.4), row(2024, "MAA", "Action", amount=5.4)]
        rows += [row(2024, "MAA", "Action", "Produits", amount=999.0)]
        _, charges = aggregate(rows)
        self.assertEqual(charges, [("MAA", 2024, 16)])

    def test_rows_without_mission_code_are_left_out(self) -> None:
        missions, charges = aggregate([row(2024, None, None, amount=5.0), row(2024, "MAA", "Action", amount=1.0)])
        self.assertEqual([m.code for m in missions], ["MAA"])
        self.assertEqual(charges, [("MAA", 2024, 1)])

    def test_label_and_purpose_come_from_the_latest_year(self) -> None:
        rows = [
            row(2023, "MTB", "Travail et emploi", amount=1.0),
            row(2023, "MTB", "Travail et emploi", purpose="Texte 2023."),
            row(2025, "MTB", "Travail, emploi et administration des ministères sociaux", amount=2.0),
            row(2025, "MTB", "Travail, emploi et administration des ministères sociaux", purpose="Texte 2025."),
            row(2024, "MTB", "Travail et emploi bis", amount=3.0),
        ]
        missions, charges = aggregate(rows)
        self.assertEqual(len(missions), 1)
        mission = missions[0]
        self.assertEqual(mission.label, "Travail, emploi et administration des ministères sociaux")
        self.assertEqual(mission.slug, "travail-emploi-et-administration-des-ministeres-sociaux")
        self.assertEqual(mission.purpose, "Texte 2025.")
        self.assertEqual(mission.purpose_year, 2025)
        self.assertEqual(sorted(charges), [("MTB", 2023, 1), ("MTB", 2024, 3), ("MTB", 2025, 2)])

    def test_purpose_falls_back_to_the_latest_year_that_has_one(self) -> None:
        rows = [
            row(2024, "MAA", "Action", purpose="Texte 2024."),
            row(2025, "MAA", "Action extérieure", amount=1.0),
        ]
        missions, _ = aggregate(rows)
        self.assertEqual((missions[0].label, missions[0].purpose, missions[0].purpose_year), ("Action extérieure", "Texte 2024.", 2024))

    def test_fixture_gives_one_mission_per_code_with_its_purpose(self) -> None:
        missions, _ = aggregate(ROWS)
        by_code = {mission.code: mission for mission in missions}
        self.assertEqual(sorted(by_code), ["903", "MDA", "MEC", "MTA"])
        self.assertEqual(by_code["MDA"].label, "Défense")
        self.assertTrue(by_code["MDA"].purpose.startswith("La mission « Défense »"))
        self.assertEqual(by_code["MDA"].purpose_year, 2025)
        self.assertEqual(by_code["903"].purpose, "")
        self.assertEqual(len({mission.slug for mission in missions}), 4)

    def test_renamed_mission_keeps_one_page(self) -> None:
        # A code that changes between two budgets: the alias file ties the old one to the new one.
        rows = [
            row(2023, "MTE", "Travail et emploi", amount=10.0),
            row(2025, "MTB", "Travail, emploi et administration des ministères sociaux", amount=20.0),
        ]
        missions, charges = aggregate(rows, aliases={"MTE": "MTB"})
        self.assertEqual([m.code for m in missions], ["MTB"])
        self.assertEqual(sorted(charges), [("MTB", 2023, 10), ("MTB", 2025, 20)])
        # An amendment filed with the old code lands on the same page.
        slugs, unknown = amendment_slugs(["TE", "TB"], missions, aliases={"MTE": "MTB"})
        self.assertEqual(set(slugs.values()), {missions[0].slug})
        self.assertEqual(unknown, [])

    def test_a_renamed_label_under_the_same_code_is_one_mission(self) -> None:
        rows = [row(2023, "MTB", "Travail et emploi", amount=1.0), row(2025, "MTB", "Travail, emploi…", amount=1.0)]
        missions, _ = aggregate(rows)
        self.assertEqual(len(missions), 1)

    def test_two_missions_never_share_a_slug(self) -> None:
        rows = [row(2025, "MAA", "Même libellé", amount=1.0), row(2025, "MAB", "Même libellé", amount=1.0)]
        missions, _ = aggregate(rows)
        self.assertEqual(len({m.slug for m in missions}), 2)
        self.assertEqual(missions[0].slug, "meme-libelle")

    def test_alias_file_lists_only_changed_codes(self) -> None:
        aliases = load_aliases(MISSIONS_DIR / "missions_alias.csv")
        for old, new in aliases.items():
            self.assertRegex(old, r"^M[A-Z]{2}$")
            self.assertRegex(new, r"^M[A-Z]{2}$")
            self.assertNotEqual(old, new)


class AmendmentSlugTests(unittest.TestCase):
    def test_amendment_whose_code_has_no_mission_keeps_an_empty_slug_and_is_reported(self) -> None:
        missions, _ = aggregate(ROWS)
        slugs, unknown = amendment_slugs(["DA", "ZZ", "", "ZZ", "QQ"], missions)
        self.assertEqual(slugs["DA"], "defense")
        self.assertNotIn("ZZ", slugs)
        self.assertNotIn("", slugs)
        self.assertEqual(unknown, ["QQ", "ZZ"])


# General budget missions of the most recent finance bill (PLF 2026, `Type Mission` = BG, 32 codes).
# A new finance bill that adds or drops a mission changes this list and court/missions_plain.csv together;
# build_analytics_db.py also reports in meta.budgetCoverage the codes of the PLF it reads that have no phrase.
PLF_GENERAL_BUDGET_CODES = (
    "AA AB AC AD AV CA CB DA DB DC EB EC GA IA JA MA MB OA PB PC RA RB RC RD SA SB SE SF TA TB TR VA".split()
)


class PlainPhraseTests(unittest.TestCase):
    def setUp(self) -> None:
        with (MISSIONS_DIR / "missions_plain.csv").open(encoding="utf-8", newline="") as handle:
            self.rows = list(csv.DictReader(handle))

    def test_every_general_budget_mission_has_a_plain_phrase(self) -> None:
        self.assertEqual(len(PLF_GENERAL_BUDGET_CODES), 32)
        self.assertEqual(sorted(row["code"] for row in self.rows), sorted(PLF_GENERAL_BUDGET_CODES))
        self.assertEqual(set(state_accounts.load_plain(MISSIONS_DIR / "missions_plain.csv")), set(PLF_GENERAL_BUDGET_CODES))

    def test_the_codes_of_the_fixture_of_the_latest_plf_are_covered(self) -> None:
        with (COURT / "credits_plf_sample.csv").open(encoding="utf-8", newline="") as handle:
            codes = {row["Code Mission"] for row in csv.DictReader(handle, delimiter=";") if row["Type Mission"] == "BG"}
        self.assertLessEqual(codes, set(state_accounts.load_plain(MISSIONS_DIR / "missions_plain.csv")))

    def test_a_phrase_is_short_lowercase_without_figures_or_final_stop(self) -> None:
        for row in self.rows:
            phrase = row["plain"]
            with self.subTest(code=row["code"]):
                self.assertTrue(phrase[0].islower(), phrase)
                self.assertFalse(phrase.endswith("."), phrase)
                self.assertFalse(any(char.isdigit() for char in phrase), phrase)
                self.assertLessEqual(len(phrase), 140)

    def test_examples_of_the_brief(self) -> None:
        by_code = state_accounts.load_plain(MISSIONS_DIR / "missions_plain.csv")
        self.assertEqual(by_code["EC"], "payer l'école, de la maternelle au lycée")
        self.assertEqual(by_code["RD"], "rendre ou annuler des impôts déjà payés ou dus")


class DumpTests(unittest.TestCase):
    def test_dump_is_read_by_source(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "state-accounts.jsonl.gz"
            with gzip.open(path, "wt", encoding="utf-8") as handle:
                handle.write(json.dumps({"source": "balances", "mission": "MAA"}) + "\n\n")
                handle.write(json.dumps({"source": "performance", "mission": "Justice"}) + "\n")
            dump = read_dump(path)
        self.assertEqual(dump, {"balances": [{"mission": "MAA"}], "performance": [{"mission": "Justice"}]})

    def test_missing_dump_is_empty(self) -> None:
        self.assertEqual(read_dump(Path("/nonexistent/state-accounts.jsonl.gz")), {})


if __name__ == "__main__":
    unittest.main()


class GeneralBudgetTests(unittest.TestCase):
    PLF = {"MTA": "Écologie, développement et mobilité durables", "MEC": "Enseignement scolaire", "MDA": "Défense"}

    def by_code(self, **kwargs):
        rows = ROWS + [row(2025, "MXJ", "Compte spécial", amount=5.0)]
        missions, _ = aggregate(rows, **kwargs)
        return {mission.code: mission for mission in missions}

    def test_general_budget_comes_from_the_plf_codes(self) -> None:
        by_code = self.by_code(general_labels=self.PLF)
        self.assertEqual(by_code["903"].general_budget, 0)
        self.assertEqual(by_code["MXJ"].general_budget, 0)
        self.assertEqual(by_code["MEC"].general_budget, 1)

    def test_general_budget_falls_back_to_the_plain_phrases(self) -> None:
        by_code = self.by_code(plain={"EC": "payer l'école", "DA": "armées"})
        self.assertEqual({code: m.general_budget for code, m in by_code.items()}, {"903": 0, "MXJ": 0, "MEC": 1, "MDA": 1, "MTA": 0})

    def test_general_budget_last_resort_excludes_digits_and_special_accounts(self) -> None:
        by_code = self.by_code()
        self.assertEqual(by_code["903"].general_budget, 0)
        self.assertEqual(by_code["MXJ"].general_budget, 0)
        self.assertEqual(by_code["MEC"].general_budget, 1)

    def test_label_is_the_accented_plf_one_for_a_general_budget_mission(self) -> None:
        by_code = self.by_code(general_labels=self.PLF)
        self.assertEqual(by_code["MTA"].label, "Écologie, développement et mobilité durables")
        self.assertEqual(by_code["MTA"].slug, "ecologie-developpement-et-mobilite-durables")
        self.assertEqual(by_code["MXJ"].label, "Compte spécial")

    def test_label_stays_the_accounts_one_without_plf(self) -> None:
        self.assertEqual(self.by_code()["MTA"].label, "Ecologie, développement et mobilité durables")

    def test_plain_phrase_is_joined_through_the_mission_code(self) -> None:
        by_code = self.by_code(plain={"EC": "payer l'école"})
        self.assertEqual(by_code["MEC"].plain, "payer l'école")
        self.assertEqual(by_code["MDA"].plain, "")
