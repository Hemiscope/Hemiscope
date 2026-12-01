from __future__ import annotations

import json
import unittest
from pathlib import Path

from dossier_steps import DossierFlags, DossierStep, dossier_flags, parse_steps

FIXTURES = Path(__file__).parent / "fixtures" / "opendata"
ADOPTED = json.loads((FIXTURES / "dossier_adopte.json").read_text(encoding="utf-8"))["dossierParlementaire"]
NIL = {"@xsi:nil": "true"}


class DossierStepsTests(unittest.TestCase):
    def test_steps_of_an_adopted_dossier_are_dated_and_ordered(self) -> None:
        steps = parse_steps(ADOPTED["actesLegislatifs"])
        dated = [s.date for s in steps if s.date]
        self.assertEqual(dated, sorted(dated))
        self.assertEqual(steps[0], DossierStep("SN1-COM-FOND-SAISIE", "SN", "2024-10-10", "Renvoi en commission au fond", "PO211490"))
        self.assertEqual(steps[1].code, "SN1-DEPOT")
        self.assertEqual(dated[-1], "2025-07-31")
        # Undated grouping acts are kept, last.
        self.assertEqual(steps[-1].date, "")
        self.assertIn("AN1", [s.code for s in steps if not s.date])
        self.assertEqual({s.chamber for s in steps}, {"AN", "SN", "CMP", "CC", "PROM"})

    def test_flags_of_an_adopted_dossier(self) -> None:
        flags = dossier_flags(parse_steps(ADOPTED["actesLegislatifs"]))
        self.assertEqual(flags, DossierFlags(True, True, "2025-07-07", "2025-07-29", "Conforme", "2025-07-31"))

    def test_no_acts_gives_no_steps_and_empty_flags(self) -> None:
        self.assertEqual(parse_steps(None), [])
        self.assertEqual(parse_steps(NIL), [])
        self.assertEqual(dossier_flags([]), DossierFlags(False, False, "", "", "", ""))

    def test_single_dict_nil_values_and_unknown_prefix(self) -> None:
        acts = {"acteLegislatif": {"codeActe": "XYZ-1", "dateActe": NIL, "organeRef": NIL, "libelleActe": NIL}}
        self.assertEqual(parse_steps(acts), [DossierStep("XYZ-1", "", "", "", "")])
        acts = {"acteLegislatif": [{"codeActe": "AN-APPLI-X", "dateActe": "2025-01-02T00:00:00.000+01:00"}]}
        self.assertEqual(parse_steps(acts)[0].chamber, "AN")


if __name__ == "__main__":
    unittest.main()
