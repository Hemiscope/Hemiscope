"""A former minister speaks as a deputy once they have left the government.

tests/fixtures/opendata_ministers holds the real directory record of Yannick
Neuder (PA794038, December 2026; addresses, staff and substitutes removed) and
the real records of the organs it points to. He was a minister in the Bayrou
government (organ PO855052, 14 December 2024 to 9 September 2025), then took
his seat back in the Droite républicaine group on 6 November 2025. The
directory lists his government membership twice: once closed on 9 September
2025, once with no end date. The organ itself carries its end date, so a
mandate cannot outlast it.
"""

from __future__ import annotations

import json
import sqlite3
import unittest
from pathlib import Path

from build_analytics_db import SCHEMA, government_speech_gaps
from reference_data import GOVERNMENT, ReferenceData
from speakers import SpeakerResolver


OPEN_DATA = Path(__file__).resolve().parent / "fixtures" / "opendata_ministers"
NEUDER = "PA794038"


def speech(day: str, role: str = "") -> dict[str, str]:
    return {"acteur_id": NEUDER, "speaker": "M. Yannick Neuder", "date": day, "role": role}


class FormerMinisterTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.reference = ReferenceData(OPEN_DATA)
        cls.resolver = SpeakerResolver(cls.reference)

    def test_the_directory_still_holds_an_open_government_mandate(self) -> None:
        # The case this guards against: without the organ's end, he would stay a minister.
        self.assertIn(("2024-12-24", ""), self.raw_government_mandates())

    def test_a_minister_on_the_day_speaks_for_the_government(self) -> None:
        self.assertEqual(self.resolver.resolve(speech("2025-05-14")).party_at_speech, GOVERNMENT)
        self.assertTrue(self.reference.actor(NEUDER).in_government("2025-09-09"))

    def test_after_the_government_ended_he_speaks_as_a_deputy_of_his_group(self) -> None:
        # Real speech: 3 December 2025, back in the chamber as a deputy.
        identity = self.resolver.resolve(speech("2025-12-03"))
        self.assertEqual(identity.party_at_speech, "DR")
        self.assertFalse(identity.as_government)
        self.assertFalse(self.reference.actor(NEUDER).in_government("2025-09-10"))

    def test_his_amendments_and_questions_follow_the_same_date_rule(self) -> None:
        self.assertEqual(self.reference.actor(NEUDER).party_on("2025-11-14"), "DR")

    def test_the_quality_written_in_the_report_still_wins(self) -> None:
        # An outgoing minister handling current affairs is still called "ministre".
        self.assertEqual(self.resolver.resolve(speech("2025-09-15", "ministre de la santé")).party_at_speech, GOVERNMENT)

    def test_the_build_reports_government_speeches_by_someone_no_longer_a_minister(self) -> None:
        db = sqlite3.connect(":memory:")
        db.executescript(SCHEMA)
        db.execute("INSERT INTO politicians VALUES (1, 'yannick-neuder--dr', 'M. Yannick Neuder', 'DR', ?)", (NEUDER,))
        db.execute("INSERT INTO politicians VALUES (2, 'x--gouv', 'M. X', 'GOUV', 'PA-unknown')")
        rows = [
            ("s1", 1, "GOUV", "2025-05-14"),  # minister that day: fine
            ("s2", 1, "DR", "2025-12-03"),  # deputy that day: fine
            ("s3", 1, "GOUV", "2025-12-03"),  # no longer a minister: reported
            ("s4", 1, "GOUV", "2025-12-03"),
            ("s5", 2, "GOUV", "2025-12-03"),  # not in the directory: nothing to check against
        ]
        db.executemany(
            "INSERT INTO speeches (speech_id, pid, party, date, month, session_uid, debate_title, section_code,"
            " bill_number, words, tokens) VALUES (?, ?, ?, ?, '', '', '', '', '', 0, 0)",
            rows,
        )
        self.assertEqual(government_speech_gaps(db, self.reference), [(NEUDER, "M. Yannick Neuder", "2025-12-03", 2)])

    def raw_government_mandates(self) -> list[tuple[str, str]]:
        raw = json.loads((OPEN_DATA / "amo" / "json" / "acteur" / f"{NEUDER}.json").read_text(encoding="utf-8"))
        return [
            (mandate["dateDebut"][:10], (mandate.get("dateFin") or "")[:10])
            for mandate in raw["acteur"]["mandats"]["mandat"]
            if mandate["typeOrgane"] == "GOUVERNEMENT" and mandate["dateDebut"] >= "2024"
        ]


if __name__ == "__main__":
    unittest.main()
