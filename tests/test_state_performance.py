from __future__ import annotations

import json
import unittest
from dataclasses import replace
from pathlib import Path

from state_accounts import Mission
from state_performance import Indicator, indicators, normalize_rap_row, status_of, unmatched_labels


COURT = Path(__file__).resolve().parent / "fixtures" / "court"
ROWS = json.loads((COURT / "performance_sample.json").read_text(encoding="utf-8"))
RAP_ROWS = json.loads((COURT / "performance_rap_sample.json").read_text(encoding="utf-8"))
MISSIONS = [
    Mission("MDA", "Défense", "defense", "", 2025),
    Mission("MEC", "Enseignement scolaire", "enseignement-scolaire", "", 2025),
    Mission("MTB", "Travail, emploi et administration des ministères sociaux", "travail-emploi", "", 2025),
    Mission("MTA", "Ecologie, développement et mobilité durables", "ecologie", "", 2025),
]


class StatusTests(unittest.TestCase):
    def test_indicator_status_maps_the_five_official_labels(self) -> None:
        self.assertEqual(status_of("cible atteinte"), "reached")
        self.assertEqual(status_of("amélioration"), "improved")
        self.assertEqual(status_of("absence amélioration"), "not_improved")
        self.assertEqual(status_of("donnée non renseignée"), "missing")
        self.assertEqual(status_of("donnée non retenue"), "missing")
        self.assertEqual(status_of(None), "missing")
        self.assertEqual(status_of(""), "missing")

    def test_official_status_is_kept_when_no_result_is_published(self) -> None:
        self.assertEqual(status_of("cible atteinte"), "reached")
        raw = dict(ROWS[0], atteinte_de_la_cible="cible atteinte", execution=None)
        item = indicators([raw], MISSIONS)[0]
        self.assertEqual(item.status, "reached")
        self.assertIsNone(item.actual)

    def test_an_empty_status_is_missing(self) -> None:
        self.assertEqual(status_of(""), "missing")
        self.assertEqual(status_of(None), "missing")
        raw = dict(ROWS[0], atteinte_de_la_cible="", execution=3.0)
        self.assertEqual(indicators([raw], MISSIONS)[0].status, "missing")


class IndicatorTests(unittest.TestCase):
    def test_indicator_attaches_to_its_mission_by_label(self) -> None:
        found = indicators(ROWS, MISSIONS)
        codes = {item.mission_code for item in found}
        self.assertEqual(codes, {"MDA", "MEC", "MTB"})
        defence = [item for item in found if item.mission_code == "MDA"]
        self.assertEqual({item.year for item in defence}, {2023, 2024})
        # "Travail et emploi", the label of the budgets before the rename, reaches the renamed mission.
        self.assertTrue(any(item.mission_code == "MTB" for item in found))
        self.assertEqual(len(found), len(ROWS))

    def test_label_matching_ignores_accents_case_and_spacing(self) -> None:
        sample = dict(ROWS[0], mission="  ENSEIGNEMENT   scolaire ", code_externe_objectif=None)
        self.assertEqual(indicators([sample], MISSIONS)[0].mission_code, "MEC")
        sample = dict(ROWS[0], mission="Écologie, développement et mobilité durables", code_externe_objectif=None)
        self.assertEqual(indicators([sample], MISSIONS)[0].mission_code, "MTA")

    def test_unknown_label_is_left_out_and_reported(self) -> None:
        stray = dict(ROWS[0], mission="Mission inventée", code_externe_objectif=None)
        self.assertEqual(indicators([stray], MISSIONS), [])
        self.assertEqual(unmatched_labels([stray, ROWS[0]], MISSIONS), ["Mission inventée"])
        self.assertEqual(unmatched_labels(ROWS, MISSIONS), [])

    def test_mission_objective_code_names_the_mission_when_the_label_is_unknown(self) -> None:
        old = dict(ROWS[0], mission="Libellé d'un ancien budget", code_externe_objectif="MDA-2")
        self.assertEqual(indicators([old], MISSIONS)[0].mission_code, "MDA")

    def test_programme_objective_code_alone_does_not_attach(self) -> None:
        orphan = dict(ROWS[0], mission="Libellé d'un ancien budget", code_externe_objectif="P144-1")
        self.assertEqual(indicators([orphan], MISSIONS), [])

    def test_fields_are_carried_over(self) -> None:
        first = indicators(ROWS[:1], MISSIONS)[0]
        raw = ROWS[0]
        self.assertEqual(first.year, int(raw["annee"]))
        self.assertEqual(first.objective, " ".join(raw["libelle_objectif"].split()))
        self.assertEqual(first.indicator, " ".join(raw["libelle_indicateur"].split()))
        self.assertEqual(first.unit, raw["unite"] or "")
        self.assertEqual(first.target, raw["cible"])
        self.assertEqual(first.actual, raw["execution"])

    def test_indicators_are_instances(self) -> None:
        self.assertTrue(all(isinstance(item, Indicator) for item in indicators(ROWS, MISSIONS)))

    def test_data_not_filled_in_is_counted_not_dropped(self) -> None:
        found = indicators(ROWS, MISSIONS)
        statuses = {item.status for item in found}
        self.assertIn("missing", statuses)
        self.assertGreaterEqual(len([i for i in found if i.status == "missing"]), 3)

    def test_programme_code_is_text_and_empty_for_a_mission_level_row(self) -> None:
        mission_level = replace_row(ROWS[0], code_programme=None)
        programme_level = replace_row(ROWS[0], code_programme=144.0)
        self.assertEqual(indicators([mission_level], MISSIONS)[0].programme, "")
        self.assertEqual(indicators([programme_level], MISSIONS)[0].programme, "144")

    def test_rap_rows_become_indicators_of_the_year_they_report(self) -> None:
        normalized = [normalize_rap_row(raw) for raw in RAP_ROWS]
        found = indicators(normalized, MISSIONS)
        self.assertEqual({item.year for item in found}, {2025})
        self.assertEqual({item.mission_code for item in found}, {"MDA", "MTB"})
        by_unit = {(item.mission_code, item.target, item.actual, item.status) for item in found}
        self.assertIn(("MDA", 8.0, 8.0, "reached"), by_unit)
        # "80,9" with a decimal comma and "25 000 000" with spaces read as numbers.
        self.assertIn(("MTB", 81.0, 80.9, "not_improved"), by_unit)
        self.assertEqual(normalize_rap_row({**RAP_ROWS[0], "exec_2025": "25 000 000"})["execution"], 25000000.0)
        self.assertIsNone(normalize_rap_row({**RAP_ROWS[0], "exec_2025": "Oui"})["execution"])


def replace_row(raw: dict, **changes) -> dict:
    return {**raw, **changes}


if __name__ == "__main__":
    unittest.main()
